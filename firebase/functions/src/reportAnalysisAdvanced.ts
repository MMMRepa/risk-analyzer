import { bucket, db, getGenkitAI } from "./firebase-config";
import { StorageObjectData } from "firebase-functions/v2/storage";
import * as logger from "firebase-functions/logger";
import { z } from "genkit";
import { RiskDomain, SubdomainScore, ReportSummary } from "./types/index";
import { convertOfficeToPdfInBucket, isOfficeDoc } from "./drive";
import {
  buildAnalyzePromptGlobal,
  getAnalysisPromptForCompany,
  getSignedUrl,
  loadCompanyRules,
  resolveCompanyId,
  retryWithBackoff,
  updateFileStatus,
} from "./helpers";
import { RiskAnalyzeSchema } from "./Schemas";

// ---------- SCHEMAS ----------

const PersonInfoSchema = z.object({
  fullName: z.string().optional(),
  position: z.string().optional(),
  company: z.string().optional(),
  checkType: z.string().optional(),
  checkDate: z.string().optional(),
  birthYear: z.number().optional(),
  researchDateTime: z.string().optional(),
});

const SummarySchema = z.object({
  summary: z
    .string()
    .max(500)
    .describe("Краткое резюме самых критичных рисков (максимум 100 слов)"),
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

// Функция для извлечения основного домена из полного названия
function extractMainDomain(domainFullName: string): RiskDomain {
  // Извлекаем основную категорию до первого слэша или скобки
  const mainDomain = domainFullName
    .split("/")[0]
    .split("(")[0]
    .trim()
    .toUpperCase();

  // Сопоставляем с известными доменами
  const domainMapping: Record<string, RiskDomain> = {
    "МАХІНАЦІЇ З МАЙНОМ": "ТМЦ",
    "ФІНАНСОВІ МАХІНАЦІЇ": "ФИНАНСЫ",
    "КОРУПЦІЙНІ СХЕМИ": "КІ",
    "ІНФОРМАЦІЙНІ РИЗИКИ": "ИНФ",
    "ПЕРСОНАЛЬНІ ФІНАНСОВІ РИЗИКИ": "ПФР",
    "ЕФЕКТИВНІСТЬ РОБОТИ": "ЭФФЕКТИВНОСТЬ",
    // Также поддерживаем прямые сокращения
    ТМЦ: "ТМЦ",
    ФИНАНСЫ: "ФИНАНСЫ",
    КІ: "КІ",
    ИНФ: "ИНФ",
    ПФР: "ПФР",
    ЭФФЕКТИВНОСТЬ: "ЭФФЕКТИВНОСТЬ",
  };

  return domainMapping[mainDomain] || domainMapping[domainFullName] || "ТМЦ";
}

// Функция для корректировки уровня риска с учетом обмана
function adjustRiskLevelForDeception(
  riskLevel: number,
  hasDeception: boolean
): 1 | 2 | 3 | 4 {
  if (!hasDeception) {
    return riskLevel as 1 | 2 | 3 | 4;
  }

  // Если полиграф выявил обман, увеличиваем уровень риска на 1 (максимум 4)
  const adjustedLevel = Math.min(riskLevel + 1, 4);

  logger.info("📈 Корректировка уровня риска из-за выявленного обмана", {
    originalLevel: riskLevel,
    adjustedLevel,
    hasDeception,
  });

  return adjustedLevel as 1 | 2 | 3 | 4;
}

// ИИ-анализ доменов и общего вывода
async function analyzeDomainsSummary(
  validatedResults: any[],
  ai: any
): Promise<{
  domainSummary: string;
  criticalIssues: string[];
  overallConclusion: string;
  finalRiskLevel: 1 | 2 | 3 | 4;
  domains: Array<{
    domain: RiskDomain;
    group: 1 | 2 | 3 | 4;
    summary: string;
  }>;
}> {
  if (validatedResults.length === 0) {
    return {
      domainSummary: "Анализ не выявил значительных рисков.",
      criticalIssues: [],
      overallConclusion: "Серьезных нарушений не обнаружено.",
      finalRiskLevel: 1,
      domains: [],
    };
  }

  // Группируем результаты по основным доменам (группам риска)
  const domainGroups = new Map<RiskDomain, any[]>();
  validatedResults.forEach((r) => {
    const mainDomain = extractMainDomain(r.domainFullName);
    if (!domainGroups.has(mainDomain)) {
      domainGroups.set(mainDomain, []);
    }
    domainGroups.get(mainDomain)!.push(r);
  });

  // Анализируем каждую группу риска отдельно
  const domainAnalyses: Array<{
    domain: RiskDomain;
    group: 1 | 2 | 3 | 4;
    summary: string;
  }> = [];

  for (const [domain, results] of domainGroups.entries()) {
    const problematicResults = results.filter((r) => r.riskLevel >= 2);

    if (problematicResults.length === 0) {
      // Если нет проблем в этом домене, пропускаем
      continue;
    }

    const maxRiskLevel = Math.max(
      ...problematicResults.map((r) => r.riskLevel)
    ) as 1 | 2 | 3 | 4;

    // Создаем промпт для анализа конкретной группы риска
    const domainAnalysisPrompt = `Ты - эксперт по анализу рисков безопасности. Проанализируй группу риска "${domain}" и создай краткий вывод.

ГРУППА РИСКА: ${domain}

ВЫЯВЛЕННЫЕ ПРОБЛЕМНЫЕ ПОДЧАСТИ:
${problematicResults
  .map(
    (r, i) => `${i + 1}. ${r.subdomain} (уровень ${r.riskLevel})
   ${r.text || "Нарушение выявлено"}
   ${r.evidence?.map((e: any) => `"${e.quote}"`).join(", ") || ""}`
  )
  .join("\n\n")}

ЗАДАЧА:
Создай краткий анализ этой группы риска на основе найденных подчастей. 
- Суммируй основные проблемы в данной области
- Укажи уровень критичности
- Дай общую оценку рисков в этой группе

Максимум 2-3 предложения. Будь конкретным и объективным.

Верни только текст анализа без дополнительного форматирования.`;

    try {
      const domainResp = await retryWithBackoff(
        async () => {
          return await ai.generate({
            prompt: domainAnalysisPrompt,
          });
        },
        2,
        2000
      );

      const domainSummary =
        domainResp.text ||
        `Выявлены нарушения в области "${domain}" уровня ${maxRiskLevel}.`;

      domainAnalyses.push({
        domain,
        group: maxRiskLevel,
        summary: domainSummary,
      });

      logger.info(`📋 Анализ группы риска "${domain}" завершен`, {
        domain,
        riskLevel: maxRiskLevel,
        subpartsCount: problematicResults.length,
      });
    } catch (error) {
      logger.warn(
        `⚠️ Ошибка анализа группы "${domain}", используем базовое описание`,
        {
          domain,
          error: String(error),
        }
      );

      domainAnalyses.push({
        domain,
        group: maxRiskLevel,
        summary: `Выявлены нарушения в области "${domain}": ${problematicResults
          .map((r) => r.subdomain)
          .join(", ")}.`,
      });
    }
  }

  // Подготавливаем данные для общего анализа - только проблемные результаты
  const problematicResults = validatedResults.filter((r) => r.riskLevel >= 2);

  if (problematicResults.length === 0) {
    return {
      domainSummary: "Проверка не выявила значимых нарушений.",
      criticalIssues: [],
      overallConclusion: "Риски находятся в пределах нормы.",
      finalRiskLevel: 1,
      domains: domainAnalyses,
    };
  }

  const analysisPrompt = `Ты - эксперт по анализу рисков безопасности. На основе выявленных нарушений создай:

1. ИТОГОВЫЙ ВЫВОД ПО ГРУППАМ РИСКА - общий анализ всех проблем (не перечисление, а суммарный вывод)
2. САМЫЕ СТРАШНЫЕ НАРУШЕНИЯ - топ-3 критичных проблем
3. КРАТКИЙ ОБЩИЙ ВЫВОД - что самое опасное найдено

ВЫЯВЛЕННЫЕ НАРУШЕНИЯ:
${problematicResults
  .map(
    (r, i) => `${i + 1}. ${r.domainFullName} → ${r.subdomain} (уровень ${
      r.riskLevel
    })
   ${r.text || "Нарушение выявлено"}
   ${r.evidence?.map((e: any) => `"${e.quote}"`).join(", ") || ""}`
  )
  .join("\n\n")}

ТРЕБОВАНИЯ:
- Будь объективным и кратким
- Сосредоточься на самых серьезных проблемах
- Не повторяй одно и то же
- Итоговый уровень = максимальный среди всех нарушений

Верни JSON строго по схеме.`;

  try {
    const analysisResp = await retryWithBackoff(
      async () => {
        return await ai.generate({
          prompt: analysisPrompt,
          output: { schema: RiskAnalyzeSchema },
        });
      },
      2,
      3000
    );

    const analysis = analysisResp.output;

    if (!analysis) {
      logger.warn("⚠️ ИИ-анализ не удался, используем базовую агрегацию");
      return createSimpleFallbackAnalysis(problematicResults, domainAnalyses);
    }

    logger.info("🧠 ИИ-анализ завершен", {
      finalRiskLevel: analysis.finalRiskLevel,
      criticalIssuesCount: analysis.criticalIssues.length,
      domainsAnalyzed: domainAnalyses.length,
    });

    return {
      domainSummary: analysis.domainSummary,
      criticalIssues: analysis.criticalIssues,
      overallConclusion: analysis.overallConclusion,
      finalRiskLevel: analysis.finalRiskLevel as 1 | 2 | 3 | 4,
      domains: domainAnalyses,
    };
  } catch (error) {
    logger.warn("⚠️ Ошибка ИИ-анализа, используем базовую агрегацию", {
      error: String(error),
    });
    return createSimpleFallbackAnalysis(problematicResults, domainAnalyses);
  }
}

// Фолбэк функция для случаев, когда ИИ анализ не работает
function createSimpleFallbackAnalysis(
  problematicResults: any[],
  domainAnalyses?: Array<{
    domain: RiskDomain;
    group: 1 | 2 | 3 | 4;
    summary: string;
  }>
) {
  const maxRisk = Math.max(...problematicResults.map((r) => r.riskLevel)) as
    | 1
    | 2
    | 3
    | 4;

  const criticalIssues = problematicResults
    .filter((r) => r.riskLevel >= 3 && r.text)
    .map((r) => r.text)
    .slice(0, 3);

  const domainSummary =
    problematicResults.length > 0
      ? `Выявлены нарушения в ${problematicResults.length} подчастях риска. Максимальный уровень: ${maxRisk}.`
      : "Значительных нарушений не выявлено.";

  const overallConclusion =
    criticalIssues.length > 0
      ? `Обнаружены серьезные риски: ${criticalIssues[0]}`
      : "Критических нарушений не обнаружено.";

  return {
    domainSummary,
    criticalIssues,
    overallConclusion,
    finalRiskLevel: maxRisk,
    domains: domainAnalyses || [],
  };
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
async function validateAndCorrectResults(
  results: any[],
  rules: RiskRule[],
  ai: any
): Promise<any[]> {
  if (results.length === 0) return results;

  // Подготавливаем данные для валидации
  const resultsForValidation = results.map((r, index) => ({
    index,
    ruleId: r.ruleId,
    domain: r.domainFullName,
    subdomain: r.subdomain,
    riskLevel: r.riskLevel,
    text: r.text || "",
    hasDeception: r.hasDeception || false,
  }));

  // Подготавливаем правила для сравнения
  const rulesForValidation = rules.map((rule) => ({
    ruleId: rule.id,
    domain: rule.domainFullName,
    subdomain: rule.subdomain,
    descriptions: Object.entries(rule.descriptions)
      .map(([level, desc]) => `Уровень ${level}: ${desc}`)
      .join("; "),
  }));

  const validationPrompt = `Ты - эксперт по анализу полиграфологических отчетов. Твоя задача - проверить качество проведенного анализа рисков и внести необходимые корректировки.

ПРАВИЛА МАТРИЦЫ РИСКОВ:
${rulesForValidation
  .map(
    (r) =>
      `${r.ruleId}: ${r.domain} → ${r.subdomain}
   ${r.descriptions}`
  )
  .join("\n\n")}

РЕЗУЛЬТАТЫ АНАЛИЗА ДЛЯ ПРОВЕРКИ:
${resultsForValidation
  .map(
    (r, i) =>
      `${i}. ${r.domain} → ${r.subdomain} (уровень ${r.riskLevel})${
        r.hasDeception ? " [ПРОТИВОДЕЙСТВИЕ]" : ""
      }
     Правило: ${r.ruleId}
     Обоснование: ${r.text}`
  )
  .join("\n\n")}

ЗАДАЧИ ВАЛИДАЦИИ:

1. ПОИСК ЛОЖНЫХ ОБВИНЕНИЙ (false positives):
   - Проверь, действительно ли в документе есть информация, подтверждающая каждый результат
   - Найди случаи, где ИИ "придумал" проблемы, которых нет в тексте
   - Проверь соответствие уровня риска описанию из матрицы

2. ПОИСК ПРОПУЩЕННЫХ ПРОБЛЕМ (missed issues):
   - Проанализируй документ на предмет проблем, которые могли быть пропущены
   - Сравни с правилами матрицы - возможно есть очевидные соответствия
   - Ищи скрытые или завуалированные признаки проблем

3. КОРРЕКТИРОВКИ СУЩЕСТВУЮЩИХ РЕЗУЛЬТАТОВ:
   - Проверь правильность уровней риска
   - Улучши обоснования, если они неточные
   - Добавь недостающие доказательства из текста

ВАЖНЫЕ ПРИНЦИПЫ:
- Будь строгим к ложным обвинениям - лучше пропустить сомнительное, чем обвинить невиновного
- Опирайся только на факты из документа, не домысливай
- Учитывай контекст - иногда упоминание проблемы не означает её наличие у проверяемого
- Проверяй логические связи между доказательствами и выводами
- Если по части риска было подтверждения, что человек врет - понизь группу риска по части риска на 1 уровень (максимум до 4)
- Если по части риска нет подтверждения, что человек врет - не меняй группу риска

Верни JSON с найденными проблемами и корректировками.`;

  try {
    const validationResp = await retryWithBackoff(
      async () => {
        return await ai.generate({
          prompt: validationPrompt,
          output: { schema: RiskAnalyzeSchema },
        });
      },
      2,
      3000
    );

    const validation = validationResp.output;

    if (!validation) {
      logger.warn(
        "⚠️ Валидация не удалась, возвращаем оригинальные результаты"
      );
      return results;
    }

    let correctedResults = [...results];

    // Удаляем ложные обвинения
    if (validation.falsePositives?.length > 0) {
      logger.info("❌ Найдены ложные обвинения", {
        count: validation.falsePositives.length,
        falsePositives: validation.falsePositives.map((fp: any) => ({
          index: fp.resultIndex,
          reason: fp.reason,
        })),
      });

      const falseIndexes = validation.falsePositives.map(
        (fp: any) => fp.resultIndex
      );
      correctedResults = correctedResults.filter(
        (_, index) => !falseIndexes.includes(index)
      );
    }

    // Применяем корректировки
    if (validation.corrections?.length > 0) {
      logger.info("✏️ Применяем корректировки", {
        count: validation.corrections.length,
      });

      validation.corrections.forEach((correction: any) => {
        const adjustedIndex =
          correction.resultIndex -
          (validation.falsePositives?.filter(
            (fp: any) => fp.resultIndex < correction.resultIndex
          ).length || 0);

        if (adjustedIndex >= 0 && adjustedIndex < correctedResults.length) {
          const result = correctedResults[adjustedIndex];
          if (correction.newRiskLevel)
            result.riskLevel = correction.newRiskLevel;
          if (correction.newText) result.text = correction.newText;
          if (correction.newEvidence) result.evidence = correction.newEvidence;
        }
      });
    }

    // Добавляем пропущенные проблемы
    if (validation.missedIssues?.length > 0) {
      logger.info("➕ Найдены пропущенные проблемы", {
        count: validation.missedIssues.length,
        issues: validation.missedIssues.map((issue: any) => ({
          domain: issue.domainFullName,
          subdomain: issue.subdomain,
          riskLevel: issue.riskLevel,
        })),
      });

      const missedResults = validation.missedIssues.map((issue: any) => ({
        ruleId: issue.ruleId,
        domainFullName: issue.domainFullName,
        subdomain: issue.subdomain,
        riskLevel: issue.riskLevel,
        text: issue.text,
        evidence: issue.evidence || [],
        hasDeception: issue.hasDeception || false,
      }));

      correctedResults = [...correctedResults, ...missedResults];
    }

    logger.info("✅ Валидация завершена", {
      originalCount: results.length,
      correctedCount: correctedResults.length,
      isAccurate: validation.isAccurate,
      removedFalsePositives: validation.falsePositives?.length || 0,
      addedMissedIssues: validation.missedIssues?.length || 0,
      appliedCorrections: validation.corrections?.length || 0,
    });

    return correctedResults;
  } catch (error) {
    logger.warn("⚠️ Ошибка при валидации, возвращаем оригинальные результаты", {
      error: String(error),
    });
    return results;
  }
}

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
    metadata: obj.metadata,
    bucketName: obj.bucket,
  });

  if (!filePath) {
    logger.warn("❌ Файл не найден — выходим");
    return;
  }

  logger.info("🔍 Проверяем тип файла", {
    contentType,
    filePath,
    isOffice: isOfficeDoc(contentType, filePath),
  });

  // Проверяем, не является ли это конвертированным PDF файлом
  if (contentType === "application/pdf" && filePath.includes("converted-")) {
    logger.info("⏭️ Пропускаем анализ конвертированного PDF файла", {
      filePath,
      reason: "Файл уже был проанализирован как DOCX",
    });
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
  logger.info("🏢 Извлечение companyId", {
    companyId,
    filePath,
    metadata: obj.metadata,
  });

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

  // Устанавливаем статус "analyzing" в начале анализа
  try {
    await updateFileStatus(filePath, "analyzing", "", 1);
    logger.info("📋 Статус файла обновлен на 'analyzing'", { filePath });
  } catch (statusError) {
    logger.warn("⚠️ Не удалось обновить статус файла", {
      filePath,
      error: String(statusError),
    });
  }

  try {
    let analysisPath = filePath;
    if (isOfficeDoc(contentType, filePath)) {
      logger.info("🔄 Обнаружен DOC/DOCX — конвертируем в PDF перед анализом", {
        filePath,
        contentType,
      });
      const conversionResult = await convertOfficeToPdfInBucket(
        filePath,
        contentType
      );
      analysisPath = conversionResult.pdfPath;
    }

    const mediaUrl = await getSignedUrl(analysisPath);
    logger.info("🔗 URL получен", { file: fileName });

    // 1) Извлекаем ключевые данные о человеке (по желанию)
    let personInfo: any = null;
    try {
      const personPrompt = `Ты извлекаешь структурированные данные о человеке из файла отчёта полиграфа.
Верни строго JSON со следующими необязательными полями: fullName, position, company, checkType, checkDate, birthYear, researchDateTime.`;

      const freshMedia = async () => ({
        media: { url: await getSignedUrl(analysisPath) },
      });

      const personResp = await retryWithBackoff(
        async () => {
          return await ai.generate({
            prompt: [await freshMedia(), { text: personPrompt }],
            output: { schema: PersonInfoSchema },
          });
        },
        2,
        1500
      );

      personInfo = personResp.output;
    } catch (e) {
      logger.warn("⚠️ Не удалось извлечь информацию о человеке", {
        err: String(e),
      });
    }

    // 2) Единый анализ ВСЕХ подчастей одним запросом
    const companyPrompt = await getAnalysisPromptForCompany(companyId);
    const analyzePrompt = buildAnalyzePromptGlobal(companyPrompt, rules);

    const analyzeResp = await retryWithBackoff(
      async () => {
        return await ai.generate({
          prompt: [{ media: { url: mediaUrl } }, { text: analyzePrompt }],
          output: { schema: RiskAnalyzeSchema },
        });
      },
      3,
      3000
    );

    const out = analyzeResp.output;
    if (!out || !Array.isArray(out.results)) {
      throw new Error("Модель не вернула корректный JSON (results)");
    }

    // 2.7) Валидация и корректировка результатов
    logger.info("🔬 Запуск валидации результатов против исходного документа");
    let validatedResults = out.results;
    try {
      validatedResults = await validateAndCorrectResults(
        out.results,
        rules,
        ai
      );
      logger.info("✅ Валидация завершена", {
        deduplicatedCount: out.results.length,
        validatedCount: validatedResults.length,
      });
    } catch (error) {
      logger.warn("⚠️ Ошибка валидации, используем результаты дедупликации", {
        error: String(error),
      });
    }

    // 2.8) Генерация резюме критичных рисков с помощью ИИ
    logger.info("📝 Генерация ИИ-анализа рисков");

    // 2.9) Корректировка уровней риска с учетом обмана
    logger.info("🔍 Корректировка уровней риска с учетом выявленного обмана");
    const correctedResults = validatedResults.map((r) => {
      const originalLevel = r.riskLevel;
      const correctedLevel = adjustRiskLevelForDeception(
        r.riskLevel,
        r.hasDeception
      );

      if (correctedLevel !== originalLevel) {
        logger.info("📈 Уровень риска скорректирован из-за обмана", {
          subdomain: r.subdomain,
          originalLevel,
          correctedLevel,
          hasDeception: r.hasDeception,
        });
      }

      return {
        ...r,
        riskLevel: correctedLevel,
      };
    });

    // 3) Преобразуем под фронт/сохранение
    const subdomainAnalyses: SubdomainScore[] = correctedResults.map((r) => ({
      domain: r.domainFullName as RiskDomain,
      subdomain: r.subdomain,
      group: r.riskLevel as 1 | 2 | 3 | 4,
      reason: r.riskLevel > 1 ? r.text : undefined,
    }));

    // Соберём «analysisResults» для фронтенда по ключу domain_sub
    const analysisResults: Record<string, any> = {};
    correctedResults.forEach((r) => {
      const key = `${r.domainFullName}_${r.subdomain}`;
      analysisResults[key] = {
        ruleId: r.ruleId,
        domain: r.domainFullName,
        subdomain: r.subdomain,
        group: r.riskLevel,
        reason: r.riskLevel > 1 ? r.text : undefined,
        hasDeception: !!r.hasDeception,
      };
    });

    // Выполняем ИИ-анализ доменов и общего риска
    logger.info("🧠 Запуск ИИ-анализа доменов и общего риска");
    const domainAnalysis = await analyzeDomainsSummary(correctedResults, ai);

    logger.info("📊 ИИ-анализ завершен", {
      finalRiskLevel: domainAnalysis.finalRiskLevel,
      criticalIssuesCount: domainAnalysis.criticalIssues.length,
    });

    const reportSummary: ReportSummary = {
      id: `${companyId}_${Date.now()}`,
      companyId,
      analysisDate: Date.now(),
      analyzedBy: "system", // Автоматический анализ
      status: "completed",
      finalGroup: domainAnalysis.finalRiskLevel,
      domains: [], // Упрощаем - убираем детальную разбивку по доменам
      overallAnalysis: {
        criticalIssues: domainAnalysis.criticalIssues,
        summary: domainAnalysis.domainSummary,
        conclusion: domainAnalysis.overallConclusion,
      },
    };

    // Создаем worstResults и riskLevels для совместимости с фронтендом
    const worstResults = subdomainAnalyses
      .filter((a) => a.group >= 2)
      .sort((a, b) => b.group - a.group);

    const riskLevels = {
      level4: worstResults.filter((r) => r.group === 4),
      level3: worstResults.filter((r) => r.group === 3),
      level2: worstResults.filter((r) => r.group === 2),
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

    await updateFileStatus(
      filePath,
      "completed",
      actualDocId,
      domainAnalysis.finalRiskLevel
    );

    logger.info("🎉 Анализ завершён", {
      reportId: reportSummary.id,
      docId: actualDocId,
      fileName,
      finalGroup: domainAnalysis.finalRiskLevel,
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

    // Устанавливаем статус "error" при ошибке
    try {
      await updateFileStatus(filePath, "error", "", 1);
    } catch (statusError) {
      logger.warn("⚠️ Не удалось обновить статус файла на 'error'", {
        filePath,
        error: String(statusError),
      });
    }

    await saveAnalysisError(companyId, filePath, error);
    throw error;
  }
}
