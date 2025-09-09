import { db } from "./firebase-config";
import * as logger from "firebase-functions/logger";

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

interface AnalysisPromptTemplate {
  id?: string;
  companyId: string;
  template: string;
  createdAt: any;
  updatedAt: any;
}

// Получить промпт для компании
export async function getAnalysisPrompt(req: any, res: any) {
  try {
    const { companyId } = req.params;

    if (!companyId) {
      res.status(400).json({ error: "companyId обязателен" });
      return;
    }

    logger.info("📝 Получаем промпт для компании", { companyId });

    const promptQuery = await db
      .collection("analysisPrompts")
      .where("companyId", "==", companyId)
      .limit(1)
      .get();

    if (!promptQuery.empty) {
      const promptData = promptQuery.docs[0].data() as AnalysisPromptTemplate;
      const prompt = {
        id: promptQuery.docs[0].id,
        ...promptData,
      };

      logger.info("✅ Промпт найден", { companyId, promptId: prompt.id });
      res.json(prompt);
    } else {
      // Создаем стандартный промпт для новой компании
      logger.info("📝 Создаем стандартный промпт для компании", { companyId });

      const newPrompt: AnalysisPromptTemplate = {
        companyId,
        template: DEFAULT_ANALYSIS_PROMPT,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const docRef = await db.collection("analysisPrompts").add(newPrompt);

      res.json({
        id: docRef.id,
        ...newPrompt,
      });
    }
  } catch (error) {
    logger.error("❌ Ошибка получения промпта", {
      error: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ error: "Внутренняя ошибка сервера" });
  }
}

// Обновить промпт для компании
export async function updateAnalysisPrompt(req: any, res: any) {
  try {
    const { companyId } = req.params;
    const { template } = req.body;

    if (!companyId) {
      res.status(400).json({ error: "companyId обязателен" });
      return;
    }

    if (!template || typeof template !== "string") {
      res
        .status(400)
        .json({ error: "template обязателен и должен быть строкой" });
      return;
    }

    // Проверяем наличие обязательных переменных
    const requiredVariables = [
      "{{domain}}",
      "{{subdomain}}",
      "{{descriptions.1}}",
      "{{descriptions.2}}",
      "{{descriptions.3}}",
      "{{descriptions.4}}",
    ];

    const missingVariables = requiredVariables.filter(
      (variable) => !template.includes(variable)
    );

    if (missingVariables.length > 0) {
      res.status(400).json({
        error: "В промпте отсутствуют обязательные переменные",
        missingVariables,
        requiredVariables,
      });
      return;
    }

    logger.info("📝 Обновляем промпт для компании", { companyId });

    const promptQuery = await db
      .collection("analysisPrompts")
      .where("companyId", "==", companyId)
      .limit(1)
      .get();

    if (!promptQuery.empty) {
      // Обновляем существующий промпт
      const docRef = promptQuery.docs[0].ref;
      await docRef.update({
        template,
        updatedAt: new Date(),
      });

      logger.info("✅ Промпт обновлен", { companyId, promptId: docRef.id });

      const updatedDoc = await docRef.get();
      res.json({
        id: docRef.id,
        ...updatedDoc.data(),
      });
    } else {
      // Создаем новый промпт
      const newPrompt: AnalysisPromptTemplate = {
        companyId,
        template,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const docRef = await db.collection("analysisPrompts").add(newPrompt);

      logger.info("✅ Новый промпт создан", { companyId, promptId: docRef.id });

      res.json({
        id: docRef.id,
        ...newPrompt,
      });
    }
  } catch (error) {
    logger.error("❌ Ошибка обновления промпта", {
      companyId: req.params?.companyId,
      error: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ error: "Внутренняя ошибка сервера" });
  }
}
