import { db } from "./firebase-config";
import * as logger from "firebase-functions/logger";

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
