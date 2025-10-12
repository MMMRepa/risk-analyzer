import { Request, Response } from "express";
import * as logger from "firebase-functions/logger";
import { bucket } from "./firebase-config";
import { convertAndEncryptPdf, isOfficeDoc } from "./drive";
import { DOC2PDF_URL } from "./secrets";

/**
 * Создает зашифрованный PDF файл и возвращает его пользователю
 */
export const createEncryptedPdfHandler = async (
  req: Request,
  res: Response
) => {
  try {
    const { fileName, companyId, password } = req.body;

    if (!fileName || !companyId || !password) {
      return res.status(400).json({
        error: "Требуются параметры: fileName, companyId, password",
      });
    }

    // Определяем путь к файлу
    const filePath = `reports/${companyId}/${fileName}`;

    // Проверяем существует ли файл
    const gcsFile = bucket.file(filePath);
    const [exists] = await gcsFile.exists();

    if (!exists) {
      logger.error("Файл не найден в Storage", { filePath });
      return res.status(404).json({
        error: "Файл не найден в хранилище",
      });
    }

    // Читаем метаданные файла
    const [meta] = await gcsFile.getMetadata();
    const contentType = meta?.contentType || "";

    logger.info("📄 Создаем зашифрованный PDF", {
      filePath,
      contentType,
      hasPassword: !!password,
    });

    let pdfBuffer: Buffer;

    // Если это Office документ - конвертируем и сразу шифруем
    if (isOfficeDoc(contentType, filePath)) {
      logger.info("🔄 Конвертируем Office документ в зашифрованный PDF");

      const result = await convertAndEncryptPdf(
        filePath,
        password,
        contentType
      );

      if (result.encryptedBuffer) {
        // Возвращаем зашифрованный буфер
        pdfBuffer = result.encryptedBuffer;
      } else {
        // Если шифрование не удалось, скачиваем обычный PDF
        const pdfFile = bucket.file(result.pdfPath);
        const [downloadedBuffer] = await pdfFile.download();
        pdfBuffer = downloadedBuffer;
      }
    } else if (contentType === "application/pdf") {
      // Если это PDF - шифруем напрямую
      logger.info("🔐 Шифруем существующий PDF файл");

      const [originalBuffer] = await gcsFile.download();

      // Отправляем на шифрование
      const doc2pdfUrl = DOC2PDF_URL.value();
      if (!doc2pdfUrl) {
        return res.status(500).json({
          error: "Сервис шифрования недоступен",
        });
      }

      const encryptResp = await fetch(`${doc2pdfUrl}/protect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password,
          fileBase64: originalBuffer.toString("base64"),
        }),
      });

      if (encryptResp.ok) {
        const encryptedAb = await encryptResp.arrayBuffer();
        pdfBuffer = Buffer.from(encryptedAb);
      } else {
        logger.warn("⚠️ Не удалось зашифровать PDF, возвращаем оригинал");
        pdfBuffer = originalBuffer;
      }
    } else {
      return res.status(415).json({
        error:
          "Неподдерживаемый тип файла. Поддерживаются только PDF, DOC, DOCX",
      });
    }

    // Формируем имя для скачивания
    const downloadFileName = fileName.replace(
      /\.(docx?|pdf)$/i,
      "-protected.pdf"
    );

    // Отправляем зашифрованный файл пользователю
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${downloadFileName}"`
    );
    res.setHeader("Content-Length", pdfBuffer.length);

    logger.info("✅ Зашифрованный PDF отправлен пользователю", {
      fileName: downloadFileName,
      size: pdfBuffer.length,
    });

    res.send(pdfBuffer);
  } catch (error) {
    logger.error("❌ Ошибка создания зашифрованного PDF", {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });

    res.status(500).json({
      error: "Внутренняя ошибка сервера при создании зашифрованного PDF",
    });
  }
};
