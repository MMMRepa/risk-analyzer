import { bucket, db, getGenkitAI } from "./firebase-config";
import { StorageObjectData } from "firebase-functions/v2/storage";
import * as logger from "firebase-functions/logger";
import { z } from "genkit";
import { RiskDomain, SubdomainScore, ReportSummary } from "./types/index";

const AnalyzeSchema = z.object({
  riskLevel: z.number().min(1).max(4).describe("Уровень риска"),
  text: z.string().describe("Краткий вывод по подчасти риска").optional(),
});

const PersonInfoSchema = z.object({
  fullName: z.string().describe("ФИО человека из отчета").optional(),
  position: z.string().describe("Должность").optional(),
  company: z.string().describe("Компания/организация").optional(),
  checkType: z.string().describe("Тип проверки").optional(),
  checkDate: z.string().describe("Дата проверки").optional(),
  birthYear: z.number().describe("Год рождения").optional(),
  researchDateTime: z.string().describe("Время и дата исследования").optional(),
});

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

const DEFAULT_ANALYSIS_PROMPT = `РОЛЬ/ІНСТРУКЦІЯ
Ты аналитик рисков. Оценивай только по тексту приложенного отчёта полиграфа. Без домыслов. Определи уровень риска этой ПОДЧАСТИ.

КОНТЕКСТ
Риска: {{domainFullName}}
Подчасть риска: {{subdomain}}

ШКАЛА ОЦЕНКИ (выбери один уровень):
1: {{descriptions.1}}
2: {{descriptions.2}}
3: {{descriptions.3}}
4: {{descriptions.4}}

ПРАВИЛА АНАЛИЗА:
- Анализируй ТОЛЬКО информацию из приложенного документа
- Если в отчёте полиграфолога указано «недостоверная информация» по этой теме — снижай уровень на 1 (но не ниже 1) и отмечай hasDeception: true
- Если итоговый уровень = 1 — оставь reason пустым
- Если уровень 2/3/4 — дай краткое объяснение (до 30 слов)

Верни результат в JSON формате:
{
  "riskLevel": число от 1 до 4,
  "text": "краткое обоснование если уровень > 1"
}`;

async function getAnalysisPromptForCompany(companyId: string): Promise<string> {
  try {
    const promptQuery = await db
      .collection("analysisPrompts")
      .where("companyId", "==", companyId)
      .limit(1)
      .get();

    if (!promptQuery.empty) {
      const promptData = promptQuery.docs[0].data() as AnalysisPromptTemplate;
      logger.info("📝 Загружен кастомный промпт для компании", {
        companyId,
        promptId: promptQuery.docs[0].id,
        templateLength: promptData.template.length,
      });
      return promptData.template;
    } else {
      // Создаем стандартный промпт для новой компании
      logger.info("📝 Создаем стандартный промпт для компании", { companyId });
      const newPrompt = {
        companyId,
        template: DEFAULT_ANALYSIS_PROMPT,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      await db.collection("analysisPrompts").add(newPrompt);
      return DEFAULT_ANALYSIS_PROMPT;
    }
  } catch (error) {
    logger.warn("⚠️ Ошибка загрузки промпта, используем стандартный", {
      companyId,
      error: error instanceof Error ? error.message : String(error),
    });
    return DEFAULT_ANALYSIS_PROMPT;
  }
}

function createPromptForRule(rule: RiskRule, promptTemplate: string): string {
  const { domainFullName, subdomain, descriptions } = rule;

  // Заменяем переменные в шаблоне
  let prompt = promptTemplate
    .replace(/\{\{domain\}\}/g, domainFullName || "Неизвестный домен")
    .replace(/\{\{subdomain\}\}/g, subdomain);

  // Заменяем descriptions
  prompt = prompt
    .replace(
      /\{\{descriptions\.1\}\}/g,
      descriptions["1"] || "Минимальный риск"
    )
    .replace(/\{\{descriptions\.2\}\}/g, descriptions["2"] || "Низкий риск")
    .replace(/\{\{descriptions\.3\}\}/g, descriptions["3"] || "Средний риск")
    .replace(/\{\{descriptions\.4\}\}/g, descriptions["4"] || "Высокий риск");

  return prompt;
}

function createPersonInfoPrompt(): string {
  return `РОЛЬ/ИНСТРУКЦИЯ
Ты специалист по извлечению данных из документов. Извлеки из приложенного отчета полиграфа следующую информацию о проверяемом человеке.

ЗАДАЧА
Найди и извлеки из документа:
- ФИО человека (полное имя проверяемого)
- Должность
- Компания/организация
- Тип проверки (например: периодическая, внеплановая, при приеме на работу, и т.д.)
- Дата проверки
- Год рождения
- Время и дата исследования/тестирования

ПРАВИЛА:
- Извлекай ТОЛЬКО информацию, которая явно указана в документе
- Если какая-то информация отсутствует, не указывай её в ответе
- Даты указывай в том формате, в котором они представлены в документе
- Не домысливай и не интерпретируй данные

Верни результат в JSON формате:
{
  "fullName": "ФИО если найдено",
  "position": "должность если найдена",
  "company": "компания если найдена", 
  "checkType": "тип проверки если найден",
  "checkDate": "дата проверки если найдена",
  "birthYear": год_рождения_числом_если_найден,
  "researchDateTime": "дата и время исследования если найдены"
}`;
}

async function loadCompanyRules(companyId: string): Promise<RiskRule[]> {
  const snap = await db
    .collection("riskMatrixRules")
    .where("companyId", "==", companyId)
    .get();

  const rules = snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as any),
  })) as RiskRule[];
  return rules;
}

export async function analyzeReportLogic(event: { data: StorageObjectData }) {
  const startTime = Date.now();
  const obj = event.data;
  const filePath = obj.name;
  const fileName = filePath?.split("/").pop() || "unknown";
  const contentType = obj.contentType || "";

  const ai = getGenkitAI();

  // НОВАЯ ЛОГИКА: Параллельная обработка с батчингом
  // Анализы теперь выполняются параллельно внутри батчей для ускорения
  // Размер батча можно настроить через переменную AI_BATCH_SIZE (по умолчанию 5)

  logger.info("🚀 НАЧИНАЕМ АНАЛИЗ ФАЙЛА", {
    filePath,
    fileName,
    contentType,
    fileSize: obj.size,
    timeGenerated: obj.timeCreated,
  });

  if (!filePath) {
    logger.warn("❌ Файл не найден, пропускаем анализ");
    return;
  }

  const allowed = [
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text/plain",
  ];

  if (!allowed.includes(contentType)) {
    logger.info("⏭️ Неподдерживаемый тип файла, пропускаем", {
      contentType,
      supportedTypes: allowed,
    });
    return;
  }

  const companyId = resolveCompanyId(obj);
  if (!companyId) {
    logger.error("❌ CompanyId не найден", {
      filePath,
      metadata: obj.metadata,
    });
    return;
  }

  logger.info("🏢 Компания определена", { companyId, filePath });

  const rules = await loadCompanyRules(companyId);
  if (!rules.length) {
    logger.warn("⚠️ Матрица рисков не найдена", {
      companyId,
      filePath,
      message: "Загрузите матрицу рисков для компании перед анализом",
    });
    return;
  }

  logger.info("📋 Матрица рисков загружена", {
    companyId,
    rulesCount: rules.length,
    domains: [...new Set(rules.map((r) => r.domainFullName))],
  });

  try {
    logger.info("🔗 Получаем подписанный URL для доступа к файлу", {
      filePath,
    });
    const mediaUrl = await getSignedUrl(filePath);
    logger.info("✅ URL получен успешно", {
      mediaUrl: mediaUrl.substring(0, 100) + "...",
    });

    // Извлекаем информацию о человеке из документа
    logger.info("👤 Извлекаем информацию о человеке из документа");
    let personInfo = null;
    try {
      const personPrompt = createPersonInfoPrompt();
      const personResponse = await ai.generate({
        prompt: [{ media: { url: mediaUrl } }, { text: personPrompt }],
        output: { schema: PersonInfoSchema },
      });

      personInfo = personResponse.output;
    } catch (error) {
      logger.warn("⚠️ Не удалось извлечь информацию о человеке", {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    // Загружаем промпт для компании
    logger.info("📝 Загружаем промпт анализа для компании", { companyId });
    const promptTemplate = await getAnalysisPromptForCompany(companyId);

    // Анализируем все правила параллельно с батчингом
    logger.info("🚀 Запускаем параллельный анализ всех правил", {
      totalRules: rules.length,
      fileName: filePath.split("/").pop(),
      hasCustomPrompt: promptTemplate !== DEFAULT_ANALYSIS_PROMPT,
    });

    // Определяем размер батча (можно настроить через переменную окружения)
    const BATCH_SIZE = parseInt(process.env.AI_BATCH_SIZE || "5"); // По умолчанию 5 запросов одновременно
    const batches: RiskRule[][] = [];

    // Разбиваем правила на батчи
    for (let i = 0; i < rules.length; i += BATCH_SIZE) {
      batches.push(rules.slice(i, i + BATCH_SIZE));
    }

    logger.info(
      `📦 Разбили правила на ${batches.length} батчей по макс. ${BATCH_SIZE} правил каждый`,
      {
        totalRules: rules.length,
        batchSize: BATCH_SIZE,
        totalBatches: batches.length,
      }
    );

    // Обрабатываем батчи последовательно, но внутри каждого батча - параллельно
    const allAnalysisResults: any[] = [];

    for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
      const batch = batches[batchIndex];
      const batchProgress = `${batchIndex + 1}/${batches.length}`;
      const batchStartTime = Date.now();

      logger.info(
        `🔄 Обрабатываем батч ${batchProgress} (${batch.length} правил)`
      );

      // Создаем промисы для текущего батча
      const batchPromises = batch.map(async (rule, ruleIndex) => {
        const globalIndex = batchIndex * BATCH_SIZE + ruleIndex;
        const progress = `${globalIndex + 1}/${rules.length}`;

        logger.info(`🔍 Подготовка анализа правила ${progress}`, {
          ruleId: rule.id,
          domain: rule.domainFullName,
          subdomain: rule.subdomain,
          batch: batchProgress,
        });

        try {
          const prompt = createPromptForRule(rule, promptTemplate);

          logger.info(`📤 Отправляем запрос к ИИ для правила ${progress}`, {
            domain: rule.domainFullName,
            subdomain: rule.subdomain,
          });

          const response = await ai.generate({
            prompt: [{ media: { url: mediaUrl } }, { text: prompt }],
            output: { schema: AnalyzeSchema },
          });

          const result = response.output;
          if (!result) {
            throw new Error("No result from AI");
          }

          logger.info(`✅ Получен результат ИИ для правила ${progress}`, {
            domain: rule.domainFullName,
            subdomain: rule.subdomain,
            riskLevel: result.riskLevel,
            hasText: !!result.text,
          });

          // Создаем объект анализа
          const analysis: SubdomainScore = {
            domain: rule.domainFullName as RiskDomain,
            subdomain: rule.subdomain,
            group: result.riskLevel as 1 | 2 | 3 | 4,
            reason: result.riskLevel > 1 ? result.text : undefined,
          };

          // Объект для фронтенда
          const analysisForFrontend = {
            ...analysis,
            ruleId: rule.id,
          };

          if (result.riskLevel >= 2) {
            logger.warn(`⚠️ Обнаружен риск уровня ${result.riskLevel}`, {
              domain: rule.domainFullName,
              subdomain: rule.subdomain,
              reason: result.text,
              progress,
            });
          }

          return {
            analysis,
            analysisForFrontend,
            key: `${rule.domainFullName}_${rule.subdomain}`,
            success: true,
          };
        } catch (error) {
          logger.error(`❌ Ошибка анализа правила ${progress}`, {
            ruleId: rule.id,
            domain: rule.domainFullName,
            subdomain: rule.subdomain,
            error: error instanceof Error ? error.message : String(error),
            progress,
          });

          // Fallback анализ
          const fallbackAnalysis: SubdomainScore = {
            domain: rule.domainFullName as RiskDomain,
            subdomain: rule.subdomain,
            group: 1,
            reason: "Ошибка анализа",
          };

          return {
            analysis: fallbackAnalysis,
            analysisForFrontend: { ...fallbackAnalysis, ruleId: rule.id },
            key: `${rule.domainFullName}_${rule.subdomain}`,
            success: false,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      });

      // Выполняем анализы в текущем батче параллельно
      logger.info(`⚡ Ожидаем завершения батча ${batchProgress}...`);
      const batchResults = await Promise.all(batchPromises);
      allAnalysisResults.push(...batchResults);

      const batchTime = Date.now() - batchStartTime;
      logger.info(
        `✅ Батч ${batchProgress} завершен за ${batchTime}ms, успешно: ${
          batchResults.filter((r) => r.success).length
        }/${batchResults.length}`
      );
    }

    // Обрабатываем результаты
    const subdomainAnalyses: SubdomainScore[] = [];
    const analysisResults: Record<string, any> = {};
    let successfulAnalyses = 0;
    let failedAnalyses = 0;

    allAnalysisResults.forEach((result) => {
      subdomainAnalyses.push(result.analysis);
      analysisResults[result.key] = result.analysisForFrontend;

      if (result.success) {
        successfulAnalyses++;
      } else {
        failedAnalyses++;
      }
    });

    logger.info("📊 Параллельный анализ завершен, агрегируем результаты", {
      totalSubdomains: subdomainAnalyses.length,
      successfulAnalyses,
      failedAnalyses,
      riskySubdomains: subdomainAnalyses.filter((s) => s.group >= 2).length,
    });

    // Вычисляем финальный уровень
    const finalGroup = Math.max(...subdomainAnalyses.map((a) => a.group)) as
      | 1
      | 2
      | 3
      | 4;

    logger.info("🎯 Итоговый результат анализа", {
      finalGroup,
      riskBreakdown: {
        level4: subdomainAnalyses.filter((s) => s.group === 4).length,
        level3: subdomainAnalyses.filter((s) => s.group === 3).length,
        level2: subdomainAnalyses.filter((s) => s.group === 2).length,
        level1: subdomainAnalyses.filter((s) => s.group === 1).length,
      },
    });

    // Фильтруем худшие результаты (4 -> 2) для фронтенда
    const worstResults = subdomainAnalyses
      .filter((analysis) => analysis.group >= 2)
      .sort((a, b) => b.group - a.group); // Сортируем от худших к лучшим

    // Группируем по уровням риска
    const riskLevels = {
      level4: worstResults.filter((r) => r.group === 4),
      level3: worstResults.filter((r) => r.group === 3),
      level2: worstResults.filter((r) => r.group === 2),
    };

    // ИСПРАВЛЕНО: Сохраняем один раз после всех анализов
    const reportSummary: ReportSummary = {
      id: `${companyId}_${Date.now()}`,
      companyId,
      finalGroup,
      domains: aggregateDomains(subdomainAnalyses),
    };

    const analysisResult = {
      ...reportSummary,
      fileName: filePath.split("/").pop() || "unknown",
      filePath,
      personInfo, // Добавляем информацию о человеке
      analysisResults,
      worstResults,
      riskLevels,
      subdomainAnalyses, // Все анализы
      analysisDate: Date.now(),
      status: "completed",
    };

    logger.info("💾 Сохраняем результаты анализа в Firestore", {
      reportId: reportSummary.id,
      companyId,
      finalGroup,
      domainsCount: reportSummary.domains.length,
      fileName: analysisResult.fileName,
    });

    // Сохраняем в коллекцию reportSummaries с автогенерируемым ID
    const docRef = await db.collection("reportSummaries").add(analysisResult);
    const actualDocId = docRef.id;

    logger.info("✅ Документ сохранен с ID:", actualDocId);

    // Обновляем статус файла с реальным ID документа
    await updateFileStatus(filePath, "analyzed", actualDocId, finalGroup);

    logger.info("🎉 АНАЛИЗ УСПЕШНО ЗАВЕРШЕН!", {
      reportId: reportSummary.id,
      actualDocId: actualDocId,
      fileName: analysisResult.fileName,
      finalGroup,
      analysisTime: `${Date.now() - startTime}ms`,
      summary: `Файл проанализирован, финальная группа риска: ${finalGroup}, обнаружено ${worstResults.length} проблемных областей`,
    });
  } catch (error) {
    logger.error("❌ КРИТИЧЕСКАЯ ОШИБКА В АНАЛИЗЕ", {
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
      analysisTime: `${Date.now() - startTime}ms`,
    });

    await saveAnalysisError(companyId, filePath, error);
    throw error;
  }
}

// Вспомогательные функции
function aggregateDomains(analyses: SubdomainScore[]) {
  const domains = new Map<RiskDomain, { group: number; reasons: string[] }>();

  analyses.forEach((analysis) => {
    const existing = domains.get(analysis.domain);
    const group = Math.max(existing?.group || 1, analysis.group);
    const reasons = [...(existing?.reasons || [])];

    if (analysis.reason && analysis.group >= 2) {
      reasons.push(analysis.reason);
    }

    domains.set(analysis.domain, { group, reasons });
  });

  return Array.from(domains.entries()).map(([domain, data]) => ({
    domain,
    group: data.group as 1 | 2 | 3 | 4,
    reasons: data.reasons.length > 0 ? data.reasons : undefined,
  }));
}

async function updateFileStatus(
  filePath: string,
  status: string,
  analysisId: string,
  riskLevel: number
) {
  const fileQuery = await db
    .collection("uploadedFiles")
    .where("storagePath", "==", filePath)
    .limit(1)
    .get();

  if (!fileQuery.empty) {
    await fileQuery.docs[0].ref.update({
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
