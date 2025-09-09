import { google } from "googleapis";
import { Readable } from "stream";
import { bucket } from "./firebase-config";
import * as logger from "firebase-functions/logger";
// Инициализация Google Drive API
const auth = new google.auth.GoogleAuth({
  scopes: ["https://www.googleapis.com/auth/drive"],
});

const drive = google.drive({ version: "v3", auth });

export async function uploadToDrive(
  fileName: string,
  fileBuffer: Buffer,
  parentFolderId: string,
  mimeType: string
): Promise<string> {
  try {
    logger.info("🚀 Загружаем файл на Google Drive", {
      fileName,
      parentFolderId,
      fileSize: fileBuffer.length,
    });

    const fileMetadata = {
      name: fileName,
      parents: [parentFolderId],
    };

    const media = {
      mimeType,
      body: Readable.from(fileBuffer),
    };

    const file = await drive.files.create({
      requestBody: fileMetadata,
      media: media,
      fields: "id",
    });

    const fileId = file.data.id;
    if (!fileId) {
      throw new Error("Не удалось получить ID файла после загрузки");
    }

    logger.info("✅ Файл успешно загружен на Google Drive", { fileId });
    return fileId;
  } catch (error) {
    logger.error("❌ Ошибка при загрузке файла на Google Drive", {
      error: error instanceof Error ? error.message : String(error),
    });
    throw new Error("Ошибка загрузки на Google Drive");
  }
}

export async function createDriveFolder(
  folderName: string,
  parentFolderId?: string
): Promise<string> {
  try {
    logger.info("📁 Создаем папку на Google Drive", {
      folderName,
      parentFolderId,
    });

    const fileMetadata = {
      name: folderName,
      mimeType: "application/vnd.google-apps.folder",
      ...(parentFolderId && { parents: [parentFolderId] }),
    };

    const file = await drive.files.create({
      requestBody: fileMetadata,
      fields: "id",
    });

    const folderId = file.data.id;
    if (!folderId) {
      throw new Error("Не удалось получить ID папки после создания");
    }

    logger.info("✅ Папка успешно создана", { folderId });
    return folderId;
  } catch (error) {
    logger.error("❌ Ошибка при создании папки на Google Drive", {
      error: error instanceof Error ? error.message : String(error),
    });
    throw new Error("Ошибка создания папки на Google Drive");
  }
}

export function isOfficeDoc(contentType: string | undefined, filePath: string) {
  const ct = (contentType || "").toLowerCase();
  const byCt =
    ct ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    ct === "application/msword";
  const byExt = /\.(docx|doc)$/i.test(filePath || "");
  return byCt || byExt;
}

/** Загружает .doc/.docx из GCS → создаёт Google Doc → экспортирует PDF → кладёт PDF обратно в GCS.
 * Возвращает путь к PDF в бакете. */
export async function convertOfficeToPdfInBucket(
  gcsPath: string,
  sourceContentType: string | undefined
): Promise<string> {
  logger.info("🧩 Конвертация DOC/DOCX → PDF запущена", {
    gcsPath,
    sourceContentType,
  });

  // 1) читаем исходник из GCS
  const [buf] = await bucket.file(gcsPath).download();

  // 2) создаём Google Doc из бинарника
  const nameNoExt =
    gcsPath
      .split("/")
      .pop()!
      .replace(/\.(docx|doc)$/i, "") || "document";
  const createRes = await drive.files.create({
    requestBody: {
      name: nameNoExt,
      mimeType: "application/vnd.google-apps.document",
    },
    media: {
      mimeType:
        sourceContentType ||
        (/\.(docx)$/i.test(gcsPath)
          ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          : "application/msword"),
      body: Readable.from(buf),
    },
    fields: "id",
  });

  const docId = createRes.data.id;
  if (!docId) throw new Error("Не удалось создать Google Doc для конвертации");

  try {
    // 3) экспортируем в PDF
    const exportRes = await drive.files.export(
      { fileId: docId, mimeType: "application/pdf" },
      { responseType: "arraybuffer" }
    );
    const pdfBuffer = Buffer.from(exportRes.data as ArrayBuffer);

    // 4) сохраняем PDF обратно в бакет
    const pdfPath = gcsPath.replace(/\.(docx|doc)$/i, ".pdf");
    await bucket.file(pdfPath).save(pdfBuffer, {
      contentType: "application/pdf",
      metadata: { metadata: { convertedFrom: gcsPath } },
    });

    logger.info("✅ Конвертация завершена, PDF сохранён в GCS", { pdfPath });
    return pdfPath;
  } finally {
    // 5) чистим временный документ в Drive
    try {
      await drive.files.delete({ fileId: docId });
    } catch (e) {
      logger.warn("⚠️ Не удалось удалить временный Google Doc", {
        docId,
        err: String(e),
      });
    }
  }
}
