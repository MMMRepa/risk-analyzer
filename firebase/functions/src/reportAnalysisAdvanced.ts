import { bucket, db, getGenkitAI } from "./firebase-config";
import { StorageObjectData } from "firebase-functions/v2/storage";
import * as logger from "firebase-functions/logger";
import { z } from "genkit";
import { RiskDomain, SubdomainScore, ReportSummary } from "./types/index";
import { convertOfficeToPdfInBucket, isOfficeDoc } from "./drive";

// ---------- SCHEMAS ----------
const EvidenceSchema = z.object({
  quote: z.string().describe("Короткая цитата из отчёта"),
  loc: z.string().describe("Где в документе найдено (страница/абзац)"),
  matchedLevel: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
  ]),
});

const AnalyzeSchema = z.object({
  finalGroup: z
    .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])
    .optional(),
  results: z.array(
    z.object({
      ruleId: z.string(),
      domainFullName: z.string(),
      subdomain: z.string(),
      riskLevel: z.union([
        z.literal(1),
        z.literal(2),
        z.literal(3),
        z.literal(4),
      ]),
      text: z.string().optional(),
      hasDeception: z.boolean().optional().default(false),
      evidence: z.array(EvidenceSchema).max(5).default([]),
    })
  ),
});

const PersonInfoSchema = z.object({
  fullName: z.string().optional(),
  position: z.string().optional(),
  company: z.string().optional(),
  checkType: z.string().optional(),
  checkDate: z.string().optional(),
  birthYear: z.number().optional(),
  researchDateTime: z.string().optional(),
});

// ---------- TYPES ----------
type RiskRule = {
  id: string;
  companyId: string;
  domainFullName: string;
  subdomain: string;
  descriptions: Record<string, string>; // "1".."4"
  createdAt?: any;
  updatedAt?: any;
};

type AnalysisPromptTemplate = {
  id: string;
  companyId: string;
  template: string;
  createdAt: any;
  updatedAt: any;
};

// ---------- HELPERS ----------
async function getSignedUrl(path: string) {
  const [url] = await bucket.file(path).getSignedUrl({
    action: "read",
    expires: Date.now() + 1000 * 60 * 10,
  });
  return url;
}

function resolveCompanyId(object: any): string | null {
  const meta =
    object?.metadata?.companyId ||
    object?.metadata?.companyID ||
    object?.metadata?.company_id;
  if (meta) return String(meta);
  const name: string = object?.name || "";
  const m = name.match(/(?:^|\/)companies\/([^/]+)\//i);
  return m?.[1] || null;
}

async function loadCompanyRules(companyId: string): Promise<RiskRule[]> {
  const snap = await db
    .collection("riskMatrixRules")
    .where("companyId", "==", companyId)
    .get();

  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as any),
  })) as RiskRule[];
}

// Кастомный шаблон допускаем, но он теперь «глобальный» (не на подчасть)
const DEFAULT_ANALYSIS_PROMPT = `РОЛЬ
Ты аналитик рисков. Оцениваешь отчёт полиграфолога строго по тексту файла. Без домыслов.

ЗАДАЧА
Для КАЖДОГО правила (подчасти риска) из списка верни:
- итоговый уровень риска 1..4;
- короткое объяснение, если уровень > 1;
- до 3–5 коротких цитат (с указанием места) и соответствием уровню матрицы;
- если явно есть признаки обмана/противодействия по теме подчасти — hasDeception: true.

ВАЖНО
- Один факт учитывай ОДИН раз: выбери наиболее релевантную подчасть (например, кража → Финансы, а не «разглашение о краже»).
- Если данных по подчасти нет — уровень 1, объяснение опусти.
- Сопоставляй цитаты формулировкам уровней из матрицы (descriptions 1..4).
- Верни строго JSON по заданной схеме без текста вне JSON.`;

async function getAnalysisPromptForCompany(companyId: string): Promise<string> {
  try {
    const q = await db
      .collection("analysisPrompts")
      .where("companyId", "==", companyId)
      .limit(1)
      .get();

    if (!q.empty) {
      const data = q.docs[0].data() as AnalysisPromptTemplate;
      logger.info("📝 Кастомный промпт компании загружен", {
        companyId,
        promptId: q.docs[0].id,
      });
      return data.template || DEFAULT_ANALYSIS_PROMPT;
    } else {
      const newPrompt = {
        companyId,
        template: DEFAULT_ANALYSIS_PROMPT,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await db.collection("analysisPrompts").add(newPrompt);
      return DEFAULT_ANALYSIS_PROMPT;
    }
  } catch (e) {
    logger.warn("⚠️ Ошибка загрузки промпта, используем стандартный", {
      companyId,
      err: String(e),
    });
    return DEFAULT_ANALYSIS_PROMPT;
  }
}

// Компактно сериализуем правила для промпта (без лишнего шума)
function buildRulesSection(rules: RiskRule[]) {
  // Каждое правило: только то, что нужно модели
  // Правило: поле «domainFullName | subdomain | descriptions.1..4»
  const lines: string[] = [];
  for (const r of rules) {
    const d1 = r.descriptions?.["1"] || "";
    const d2 = r.descriptions?.["2"] || "";
    const d3 = r.descriptions?.["3"] || "";
    const d4 = r.descriptions?.["4"] || "";
    lines.push(
      [
        `- ruleId: ${r.id}`,
        `  domain: ${r.domainFullName}`,
        `  subdomain: ${r.subdomain}`,
        `  level1: ${d1}`,
        `  level2: ${d2}`,
        `  level3: ${d3}`,
        `  level4: ${d4}`,
      ].join("\n")
    );
  }
  return `ПРАВИЛА (подчасти риска):\n${lines.join("\n")}`;
}

// Генерим единый промпт
function buildAnalyzePromptGlobal(companyPrompt: string, rules: RiskRule[]) {
  return [
    companyPrompt.trim(),
    "",
    buildRulesSection(rules),
    "",
    "ФОРМАТ ОТВЕТА",
    "Верни строго JSON по схеме AnalyzeSchema (results[] по каждому ruleId).",
  ].join("\n");
}

// Домены в итог (как было)
function aggregateDomains(analyses: SubdomainScore[]) {
  const domains = new Map<RiskDomain, { group: number; reasons: string[] }>();
  analyses.forEach((a) => {
    const existing = domains.get(a.domain);
    const group = Math.max(existing?.group || 1, a.group);
    const reasons = [...(existing?.reasons || [])];
    if (a.reason && a.group >= 2) reasons.push(a.reason);
    domains.set(a.domain, { group, reasons });
  });

  return Array.from(domains.entries()).map(([domain, data]) => ({
    domain,
    group: data.group as 1 | 2 | 3 | 4,
    reasons: data.reasons.length ? data.reasons : undefined,
  }));
}

async function updateFileStatus(
  filePath: string,
  status: string,
  analysisId: string,
  riskLevel: number
) {
  const q = await db
    .collection("uploadedFiles")
    .where("storagePath", "==", filePath)
    .limit(1)
    .get();

  if (!q.empty) {
    await q.docs[0].ref.update({
      status,
      analysisId,
      analyzedAt: new Date().toISOString(),
      finalRiskLevel: riskLevel,
    });
  }
}

async function saveAnalysisError(
  companyId: string,
  filePath: string,
  error: any
) {
  await db.collection("analysisErrors").add({
    companyId,
    fileName: filePath.split("/").pop() || "unknown",
    filePath,
    error: error instanceof Error ? error.message : String(error),
    errorDate: Date.now(),
    status: "error",
  });
}

// ---------- MAIN ----------
export async function analyzeReportLogic(event: { data: StorageObjectData }) {
  const startTime = Date.now();
  const obj = event.data;
  const filePath = obj.name;
  const fileName = filePath?.split("/").pop() || "unknown";
  const contentType = obj.contentType || "";
  const ai = getGenkitAI();

  logger.info("🚀 Старт анализа файла", {
    filePath,
    fileName,
    contentType,
    fileSize: obj.size,
  });

  if (!filePath) {
    logger.warn("❌ Файл не найден — выходим");
    return;
  }

  const allowed = [
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text/plain",
  ];
  if (!allowed.includes(contentType)) {
    logger.info("⏭️ Тип файла не поддержан", { contentType, allowed });
    return;
  }

  const companyId = resolveCompanyId(obj);
  if (!companyId) {
    logger.error("❌ companyId не найден в пути/метаданных", {
      filePath,
      metadata: obj.metadata,
    });
    return;
  }

  const rules = await loadCompanyRules(companyId);
  if (!rules.length) {
    logger.warn("⚠️ Матрица рисков пуста", { companyId, filePath });
    return;
  }

  try {
    let analysisPath = filePath;
    if (isOfficeDoc(contentType, filePath)) {
      logger.info("🔄 Обнаружен DOC/DOCX — конвертируем в PDF перед анализом", {
        filePath,
        contentType,
      });
      analysisPath = await convertOfficeToPdfInBucket(filePath, contentType);
    }

    const mediaUrl = await getSignedUrl(analysisPath);
    logger.info("🔗 URL получен", { file: fileName });

    // 1) Извлекаем ключевые данные о человеке (по желанию)
    let personInfo: any = null;
    try {
      const personPrompt = `Ты извлекаешь структурированные данные о человеке из файла отчёта полиграфа.
Верни строго JSON со следующими необязательными полями: fullName, position, company, checkType, checkDate, birthYear, researchDateTime.`;
      const personResp = await ai.generate({
        prompt: [{ media: { url: mediaUrl } }, { text: personPrompt }],
        output: { schema: PersonInfoSchema },
      });
      personInfo = personResp.output;
    } catch (e) {
      logger.warn("⚠️ Не удалось извлечь информацию о человеке", {
        err: String(e),
      });
    }

    // 2) Единый анализ ВСЕХ подчастей одним запросом
    const companyPrompt = await getAnalysisPromptForCompany(companyId);
    const analyzePrompt = buildAnalyzePromptGlobal(companyPrompt, rules);

    const analyzeResp = await ai.generate({
      prompt: [{ media: { url: mediaUrl } }, { text: analyzePrompt }],
      output: { schema: AnalyzeSchema },
    });

    const out = analyzeResp.output;
    if (!out || !Array.isArray(out.results)) {
      throw new Error("Модель не вернула корректный JSON (results)");
    }

    // 3) Преобразуем под фронт/сохранение
    const subdomainAnalyses: SubdomainScore[] = out.results.map((r) => ({
      domain: r.domainFullName as RiskDomain,
      subdomain: r.subdomain,
      group: r.riskLevel as 1 | 2 | 3 | 4,
      reason: r.riskLevel > 1 ? r.text : undefined,
    }));

    const finalGroup =
      (out.finalGroup as 1 | 2 | 3 | 4) ||
      (Math.max(...subdomainAnalyses.map((a) => a.group)) as 1 | 2 | 3 | 4);

    const worstResults = subdomainAnalyses
      .filter((a) => a.group >= 2)
      .sort((a, b) => b.group - a.group);

    const riskLevels = {
      level4: worstResults.filter((r) => r.group === 4),
      level3: worstResults.filter((r) => r.group === 3),
      level2: worstResults.filter((r) => r.group === 2),
    };

    // Соберём «analysisResults» для фронтенда по ключу domain_sub
    const analysisResults: Record<string, any> = {};
    out.results.forEach((r) => {
      const key = `${r.domainFullName}_${r.subdomain}`;
      analysisResults[key] = {
        ruleId: r.ruleId,
        domain: r.domainFullName,
        subdomain: r.subdomain,
        group: r.riskLevel,
        reason: r.riskLevel > 1 ? r.text : undefined,
        hasDeception: !!r.hasDeception,
        evidence: r.evidence || [],
      };
    });

    const reportSummary: ReportSummary = {
      id: `${companyId}_${Date.now()}`,
      companyId,
      finalGroup,
      domains: aggregateDomains(subdomainAnalyses),
    };

    const analysisResult = {
      ...reportSummary,
      fileName,
      filePath,
      personInfo,
      analysisResults,
      worstResults,
      riskLevels,
      subdomainAnalyses,
      analysisDate: Date.now(),
      status: "completed",
    };

    const docRef = await db.collection("reportSummaries").add(analysisResult);
    const actualDocId = docRef.id;

    await updateFileStatus(filePath, "analyzed", actualDocId, finalGroup);

    logger.info("🎉 Анализ завершён", {
      reportId: reportSummary.id,
      docId: actualDocId,
      fileName,
      finalGroup,
      tookMs: Date.now() - startTime,
    });
  } catch (error) {
    logger.error("❌ Критическая ошибка анализа", {
      companyId,
      filePath,
      fileName,
      error:
        error instanceof Error
          ? {
              message: error.message,
              stack: error.stack?.split("\n").slice(0, 5).join("\n"),
            }
          : String(error),
      tookMs: Date.now() - startTime,
    });
    await saveAnalysisError(companyId, filePath, error);
    throw error;
  }
}
