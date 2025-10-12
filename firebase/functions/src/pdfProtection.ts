import { bucket, db } from "./firebase-config";
import * as logger from "firebase-functions/logger";
import { uploadToDrive } from "./drive";
import type { Company } from "@risk-analyzer/types";
import type { Request, Response } from "express";
import { google } from "googleapis";
import { PDF_PROTECTOR_URL } from "./secrets";

// ⬇️ локальный клиент Drive по Application Default Credentials
const drive = google.drive({
  version: "v3",
  auth: new google.auth.GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/drive"],
  }),
});

// ⬇️ helpers
function isPdf(ct?: string, path?: string) {
  const c = (ct || "").toLowerCase();
  return c === "application/pdf" || /\.pdf$/i.test(path || "");
}
function isOffice(ct?: string, path?: string) {
  const c = (ct || "").toLowerCase();
  return (
    c === "application/msword" ||
    c ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    /\.(doc|docx)$/i.test(path || "")
  );
}

export async function protectPdf(req: Request, res: Response) {
  try {
    const { companyId, fileName, password } = req.body;

    if (!companyId || !fileName || !password) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    logger.info(
      `Protection request for file: ${fileName}, company: ${companyId}`
    );

    // 1. Сначала проверяем БД на наличие уже зашифрованного файла
    const protectedFileName = fileName.replace(
      /\.(pdf|docx?|doc)$/i,
      "_protected.pdf"
    );
    const protectedDocRef = db
      .collection("protectedFiles")
      .doc(`${companyId}_${protectedFileName}`);
    const protectedDoc = await protectedDocRef.get();

    if (protectedDoc.exists) {
      const protectedData = protectedDoc.data();
      logger.info(
        `Found existing protected file in DB: ${protectedData?.filePath}`
      );

      // Генерируем download URL
      const baseUrl = `${req.protocol}://${req.get("host")}`;
      const downloadUrl = `${baseUrl}/download-protected-pdf?companyId=${companyId}&fileName=${encodeURIComponent(
        protectedFileName
      )}`;

      return res.status(200).json({
        success: true,
        downloadUrl,
        fileName: protectedFileName,
        message: "Protected file already exists",
      });
    }

    // 2. Определяем путь к PDF файлу
    let pdfFilePath = "";
    let pdfFile = null;

    // Если исходный файл уже PDF
    if (isPdf("", fileName)) {
      pdfFilePath = `reports/${companyId}/${fileName}`;
      pdfFile = bucket.file(pdfFilePath);

      const [exists] = await pdfFile.exists();
      if (!exists) {
        return res.status(404).json({ error: "PDF file not found" });
      }
    } else {
      // Если исходный файл DOC/DOCX, ищем converted-версию
      const convertedFileName = `converted-${fileName.replace(
        /\.(docx?|doc)$/i,
        ".pdf"
      )}`;
      pdfFilePath = `reports/${companyId}/${convertedFileName}`;
      pdfFile = bucket.file(pdfFilePath);

      const [exists] = await pdfFile.exists();
      if (!exists) {
        return res.status(404).json({
          error: `Converted PDF file not found: ${convertedFileName}. Please upload and convert the document first.`,
        });
      }

      logger.info(`Found converted PDF file: ${pdfFilePath}`);
    }

    // 3. Получаем PDF файл для шифрования
    const [fileBuffer] = await pdfFile.download();
    const [metadata] = await pdfFile.getMetadata();

    logger.info(
      `Protecting PDF file: ${pdfFilePath}, size: ${fileBuffer.length}`
    );

    // 4. Отправляем на защиту
    const protectionUrl = PDF_PROTECTOR_URL.value();
    logger.info(`Using PDF protection URL: ${protectionUrl}`);

    // Формируем правильный URL с endpoint /protect
    const protectEndpoint = protectionUrl.endsWith("/")
      ? `${protectionUrl}protect`
      : `${protectionUrl}/protect`;

    logger.info(`Calling protection endpoint: ${protectEndpoint}`);

    const requestBody = {
      password: password,
      fileBase64: fileBuffer.toString("base64"),
    };

    logger.info(
      `Request body size: ${JSON.stringify(requestBody).length} bytes`
    );

    const protectionResponse = await fetch(protectEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(requestBody),
    });

    logger.info(`Protection response status: ${protectionResponse.status}`);

    if (!protectionResponse.ok) {
      const errorText = await protectionResponse.text();
      logger.error(
        `PDF protection failed with status ${protectionResponse.status}:`,
        errorText
      );

      throw new Error(
        `PDF protection service unavailable. Status: ${protectionResponse.status}, Error: ${errorText}`
      );
    }

    // Получаем защищенный PDF как Buffer (сервис возвращает PDF напрямую)
    const protectedBuffer = Buffer.from(await protectionResponse.arrayBuffer());

    // 5. Сохраняем зашифрованный файл
    const protectedPath = `reports/${companyId}/protected/${protectedFileName}`;
    const protectedFile = bucket.file(protectedPath);

    await protectedFile.save(protectedBuffer, {
      metadata: {
        contentType: "application/pdf",
      },
    });

    logger.info(`Protected file saved: ${protectedPath}`);

    // 6. Сохраняем информацию в БД
    await protectedDocRef.set({
      originalFileName: fileName,
      protectedFileName: protectedFileName,
      filePath: protectedPath,
      companyId: companyId,
      createdAt: new Date().toISOString(),
      isEncrypted: true,
    });

    // 7. Загружаем в Drive (опционально)
    const company = await db.collection("companies").doc(companyId).get();
    const companyData = company.data() as Company;

    if (companyData?.driveFolderId) {
      try {
        await uploadToDrive(
          protectedFileName,
          protectedBuffer,
          companyData.driveFolderId,
          "application/pdf"
        );
        logger.info(`Protected file uploaded to Drive: ${protectedFileName}`);
      } catch (driveError) {
        logger.warn("Failed to upload to Drive:", driveError);
      }
    }

    // 8. Генерируем download URL
    const baseUrl = `${req.protocol}://${req.get("host")}`;
    const downloadUrl = `${baseUrl}/download-protected-pdf?companyId=${companyId}&fileName=${encodeURIComponent(
      protectedFileName
    )}`;

    return res.status(200).json({
      success: true,
      downloadUrl,
      fileName: protectedFileName,
      message: "Protected file created successfully",
    });
  } catch (error) {
    logger.error("PDF protection error:", error);
    return res.status(500).json({
      error: "Internal server error",
      details: error instanceof Error ? error.message : "Unknown error",
    });
  }
}

export async function downloadProtectedPdf(req: Request, res: Response) {
  try {
    const { companyId, fileName } = req.query;

    logger.info(
      `Download request: companyId=${companyId}, fileName=${fileName}`
    );

    if (!companyId || !fileName) {
      return res.status(400).json({ error: "Missing required parameters" });
    }

    const filePath = `reports/${companyId}/protected/${fileName}`;
    const file = bucket.file(filePath);

    const [exists] = await file.exists();
    if (!exists) {
      return res.status(404).json({ error: "Protected file not found" });
    }

    // Получаем файл
    const [fileBuffer] = await file.download();

    // Создаем безопасное имя файла только с ASCII символами
    const safeFileName = (fileName as string)
      .replace(/[^\w\-_.]/g, "_")
      .replace(/_{2,}/g, "_"); // убираем повторяющиеся подчеркивания

    logger.info(`Downloading file: ${fileName} as ${safeFileName}`);

    // Устанавливаем правильные заголовки для скачивания
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${safeFileName}"`
    );
    res.setHeader("Content-Length", fileBuffer.length);
    res.setHeader("Cache-Control", "no-cache");

    return res.send(fileBuffer);
  } catch (error) {
    logger.error("Download protected PDF error:", error);
    return res.status(500).json({
      error: "Internal server error",
      details: error instanceof Error ? error.message : "Unknown error",
    });
  }
}
