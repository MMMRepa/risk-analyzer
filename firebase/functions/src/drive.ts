import { google } from "googleapis";
import { Readable } from "stream";
import { bucket } from "./firebase-config";
import * as logger from "firebase-functions/logger";
import { DOC2PDF_URL, PDF_PROTECTOR_URL } from "./secrets";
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

export function isOfficeDoc(contentType: string, path: string) {
  const ext = (path.split(".").pop() || "").toLowerCase();
  const officeExt = ["doc", "docx", "rtf", "odt", "ppt", "pptx", "xls", "xlsx"];
  const officeMime = new Set([
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/rtf",
    "application/vnd.oasis.opendocument.text",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ]);
  return officeExt.includes(ext) || officeMime.has(contentType);
}

function toPdfPath(sourcePath: string): string {
  const lastDot = sourcePath.lastIndexOf(".");
  const lastSlash = sourcePath.lastIndexOf("/");

  if (lastDot === -1) return `${sourcePath}-converted.pdf`;

  const pathPart = sourcePath.slice(0, lastSlash + 1);
  const namePart = sourcePath.slice(lastSlash + 1, lastDot);
  const extension = ".pdf";

  return `${pathPart}converted-${namePart}${extension}`;
}

/** Простая конвертация .doc/.docx в PDF для анализа (без шифрования) */
export async function convertOfficeToPdfInBucket(
  sourcePath: string,
  contentType?: string
): Promise<{ pdfPath: string }> {
  const runUrl = DOC2PDF_URL.value() || "";
  if (!runUrl) {
    throw new Error("DOC2PDF_URL is not set");
  }

  const sourceFile = bucket.file(sourcePath);
  const [exists] = await sourceFile.exists();
  if (!exists) {
    throw new Error(`Source file not found: ${sourcePath}`);
  }

  // Генерируем путь для конвертированного PDF
  const pdfPath = toPdfPath(sourcePath);
  const pdfFile = bucket.file(pdfPath);

  // Проверяем, существует ли уже конвертированный файл
  const [pdfExists] = await pdfFile.exists();
  if (pdfExists) {
    logger.info("✅ Converted PDF already exists", { pdfPath });
    return { pdfPath };
  }

  logger.info("⬇️ Downloading source for conversion", {
    sourcePath,
    contentType,
  });

  const [buffer] = await sourceFile.download();

  // Отправляем в Cloud Run для конвертации (БЕЗ шифрования)
  logger.info("📤 Converting document to PDF");
  const convertUrl = runUrl.endsWith("/")
    ? `${runUrl}convert`
    : `${runUrl}/convert`;

  const resp = await fetch(convertUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fileBase64: buffer.toString("base64"),
      fileName: sourcePath.split("/").pop(),
    }),
  });

  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    throw new Error(
      `Document conversion failed: ${resp.status} ${resp.statusText} ${text}`
    );
  }

  const pdfAb = await resp.arrayBuffer();
  const pdfBuffer = Buffer.from(pdfAb);

  logger.info("⬆️ Uploading converted PDF to bucket", { pdfPath });

  // Копируем полезные метаданные (если были)
  const [meta] = await sourceFile
    .getMetadata()
    .catch(() => [{ metadata: {} } as any]);
  const metadata = (meta && meta.metadata) || {};

  // Сохраняем конвертированный PDF
  await pdfFile.save(pdfBuffer, {
    contentType: "application/pdf",
    metadata: {
      metadata: {
        ...metadata,
        originalPath: sourcePath,
        convertedAt: new Date().toISOString(),
      },
    },
    resumable: false,
  });

  logger.info("✅ Conversion completed and saved", {
    pdfPath,
    size: pdfBuffer.length,
  });

  return { pdfPath };
}

/** Конвертация + шифрование для создания защищенных PDF (отдельная функция) */
export async function convertAndEncryptPdf(
  sourcePath: string,
  password: string,
  contentType?: string
): Promise<{ pdfPath: string; encryptedBuffer: Buffer }> {
  const doc2pdfUrl = DOC2PDF_URL.value() || "";
  const pdfProtectorUrl = PDF_PROTECTOR_URL.value() || "";

  if (!doc2pdfUrl) {
    throw new Error("DOC2PDF_URL is not set");
  }
  if (!pdfProtectorUrl) {
    throw new Error("PDF_PROTECTOR_URL is not set");
  }

  const sourceFile = bucket.file(sourcePath);
  const [exists] = await sourceFile.exists();
  if (!exists) {
    throw new Error(`Source file not found: ${sourcePath}`);
  }

  logger.info("⬇️ Downloading source for conversion and encryption", {
    sourcePath,
    contentType,
  });

  const [buffer] = await sourceFile.download();

  // Отправляем в DOC2PDF сервис для конвертации
  logger.info("📤 Converting document to PDF via DOC2PDF service");
  const convertUrl = doc2pdfUrl.endsWith("/")
    ? `${doc2pdfUrl}convert`
    : `${doc2pdfUrl}/convert`;

  const resp = await fetch(convertUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fileBase64: buffer.toString("base64"),
      fileName: sourcePath.split("/").pop(),
    }),
  });

  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    throw new Error(
      `Document conversion failed: ${resp.status} ${resp.statusText} ${text}`
    );
  }

  const pdfAb = await resp.arrayBuffer();
  const pdfBuffer = Buffer.from(pdfAb);

  const pdfPath = toPdfPath(sourcePath);
  const pdfFile = bucket.file(pdfPath);

  // Сохраняем обычный PDF
  await pdfFile.save(pdfBuffer, {
    contentType: "application/pdf",
    resumable: false,
  });

  // Создаем зашифрованную версию через PDF_PROTECTOR сервис
  logger.info("🔐 Creating encrypted version via PDF_PROTECTOR service");

  const encryptUrl = pdfProtectorUrl.endsWith("/")
    ? `${pdfProtectorUrl}protect`
    : `${pdfProtectorUrl}/protect`;
  const encryptResp = await fetch(encryptUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      password,
      fileBase64: pdfBuffer.toString("base64"),
    }),
  });

  if (!encryptResp.ok) {
    const errText = await encryptResp.text().catch(() => "");
    throw new Error(
      `PDF encryption failed: ${encryptResp.status} ${encryptResp.statusText} ${errText}`
    );
  }

  const encryptedAb = await encryptResp.arrayBuffer();
  const encryptedBuffer = Buffer.from(encryptedAb);

  return {
    pdfPath,
    encryptedBuffer,
  };
}
