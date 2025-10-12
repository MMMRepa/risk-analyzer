// ...existing code...
import { StorageObjectData } from "firebase-functions/storage";
import { convertOfficeToPdfInBucket, isOfficeDoc } from "./drive";
import { getGenkitAI } from "./firebase-config";
import { getSignedUrl, retryWithBackoff } from "./helpers";
import { z } from "genkit";
import * as logger from "firebase-functions/logger";
// ...existing code...

// Объединённая функция: при загрузке файла определяет язык, затем возвращает список ошибок (массив строк)
async function onFileUploadSpellcheck(event: { data: StorageObjectData }) {
  const obj = event.data;
  const filePath = obj?.name;
  if (!filePath) {
    logger.warn("onFileUploadSpellcheck: missing file path in event");
    return null;
  }

  const contentType = obj.contentType || "";
  let analysisPath = filePath;

  try {
    // Конвертация Office -> PDF если требуется
    if (isOfficeDoc(contentType, filePath)) {
      logger.info("onFileUploadSpellcheck: converting office doc to pdf", {
        filePath,
      });
      const conv = await convertOfficeToPdfInBucket(filePath, contentType);
      analysisPath = conv.pdfPath;
    }

    const mediaUrl = await getSignedUrl(analysisPath);
    const ai = getGenkitAI();

    // 1) Детекция языка
    const detectResp = await retryWithBackoff(
      async () =>
        await ai.generate({
          prompt: [
            { media: { url: mediaUrl } },
            {
              text: `Detect the primary language of the provided document. Return only a short language code like "ru", "en" or "uk" as a plain JSON string, no other text.`,
            },
          ],
          output: { schema: z.string() },
        }),
      2,
      1500
    );

    const language =
      typeof detectResp?.output === "string" ? detectResp.output : null;
    if (!language) {
      logger.warn("onFileUploadSpellcheck: language detection returned empty", {
        filePath,
      });
      // продолжаем, но уведомляем — в спеллчеке укажем язык "unknown"
    }

    // 2) Спеллчек с указанием языка — модель возвращает массив строк (слова/фразы с ошибкой)
    const spellcheckPrompt = language
      ? `Perform a spelling/orthography check for the document in language "${language}". Return a JSON array of strings; each string must be a single misspelled word or exact phrase from the document that contains an error. Do not include context or explanations — only the words/phrases themselves. If no errors found, return an empty array.`
      : `Perform a spelling/orthography check for the document. Return a JSON array of strings; each string must be a single misspelled word or exact phrase from the document that contains an error. If no errors found, return an empty array.`;

    const spellResp = await retryWithBackoff(
      async () =>
        await ai.generate({
          prompt: [{ media: { url: mediaUrl } }, { text: spellcheckPrompt }],
          output: { schema: z.array(z.string()) },
        }),
      3,
      1500
    );

    const mistakes = Array.isArray(spellResp?.output) ? spellResp.output : [];

    logger.info("onFileUploadSpellcheck: completed", {
      filePath,
      language,
      mistakesCount: mistakes.length,
    });

    // Возвращаем результат: язык и список ошибок (массив строк)
    return { language: language ?? "unknown", mistakes };
  } catch (err) {
    logger.error("onFileUploadSpellcheck: error", {
      filePath,
      error: String(err),
    });
    return null;
  }
}

// ...existing code...
export { onFileUploadSpellcheck };
