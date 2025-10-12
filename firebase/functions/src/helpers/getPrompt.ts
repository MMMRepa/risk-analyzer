import { AnalysisPromptTemplate } from "@risk-analyzer/types";
import { db } from "../firebase-config";
import logger from "firebase-functions/logger";

const DEFAULT_ANALYSIS_PROMPT = `РОЛЬ
Ты аналитик рисков. Оцениваешь отчёт полиграфолога строго по тексту файла. Без домыслов.

ЗАДАЧА
Для КАЖДОГО правила (подчасти риска) из списка верни:
- итоговый уровень риска 1..4;
- короткое объяснение, если уровень > 1;
- до 2–3 коротких цитат (с указанием места) и соответствием уровню матрицы;
- если явно есть признаки обмана/противодействия по теме подчасти — hasDeception: true.

ВАЖНО ПРО ОБМАН (hasDeception):
- Ставь hasDeception: true только если в отчете ПРЯМО указано, что полиграф выявил ложь, обман, сокрытие информации по данной подчасти риска
- Признаки обмана: "выявлена неправда", "скрывает информацию", "дает ложные показания", "полиграф показал обман", "противодействие", "умалчивание"
- НЕ ставь hasDeception просто за наличие нарушения - только если есть указания на сокрытие/ложь именно по этой теме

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

    const data = q.docs[0].data() as AnalysisPromptTemplate;
    logger.info("📝 Кастомный промпт компании загружен", {
      companyId,
      promptId: q.docs[0].id,
    });
    return data.template || DEFAULT_ANALYSIS_PROMPT;
  } catch (e) {
    logger.warn("⚠️ Ошибка загрузки промпта, используем стандартный", {
      companyId,
      err: String(e),
    });
    return DEFAULT_ANALYSIS_PROMPT;
  }
}

export { getAnalysisPromptForCompany };
