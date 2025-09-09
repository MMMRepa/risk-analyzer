import { bucket, db } from "./firebase-config";
import * as logger from "firebase-functions/logger";
import { uploadToDrive } from "./drive";
import type { Company } from "@risk-analyzer/types";
import type { Request, Response } from "express";

const PDF_PROTECTOR_URL = "https://pdf-protector-639573384323.us-east1.run.app";

export const createProtectedPdfHandler = async (
  req: Request,
  res: Response
) => {
  try {
    const { sourceFileId, fileName, companyId, password } = req.body;

    if (!sourceFileId || !fileName || !companyId || !password) {
      return res.status(400).json({
        error:
          "The function must be called with 'sourceFileId', 'fileName', 'companyId', and 'password' arguments.",
      });
    }

    // Используем sourceFileId напрямую, если это полный путь,
    // или конструируем путь если это просто ID
    const path = sourceFileId.includes("/")
      ? sourceFileId
      : `reports/${companyId}/${sourceFileId}`;

    logger.info("📄 Скачиваем исходный PDF из GCS", { path, sourceFileId });

    const gcsFile = bucket.file(path);
    const [exists] = await gcsFile.exists();
    if (!exists) {
      logger.error("Файл не найден в Storage", { path });
      return res
        .status(404)
        .json({ error: "Source file not found in Storage." });
    }

    const [pdfBuffer] = await gcsFile.download();

    logger.info("🔐 Отправляем в Cloud Run для шифрования", {
      url: PDF_PROTECTOR_URL + "/protect",
      size: pdfBuffer.length,
    });

    const crResp = await fetch(PDF_PROTECTOR_URL + "/protect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        password,
        fileBase64: pdfBuffer.toString("base64"),
      }),
      // @ts-ignore: у Node 22 есть AbortSignal.timeout
      signal: AbortSignal.timeout(120_000),
    });

    if (!crResp.ok) {
      const errText = await crResp.text().catch(() => "");
      logger.error("❌ Cloud Run вернул ошибку", {
        status: crResp.status,
        statusText: crResp.statusText,
        body: errText?.slice(0, 500),
      });
      return res
        .status(502)
        .json({ error: "Failed to protect PDF via Cloud Run service." });
    }

    const protectedArrayBuf = await crResp.arrayBuffer();
    const protectedBuf = Buffer.from(protectedArrayBuf);

    const companyDoc = await db.collection("companies").doc(companyId).get();
    if (!companyDoc.exists) {
      logger.error("❌ Компания не найдена", { companyId });
      return res
        .status(404)
        .json({ error: `Company with ID ${companyId} not found.` });
    }

    const companyData = companyDoc.data() as Company;
    logger.info("ℹ️ Данные компании получены", {
      companyId,
      hasDriveFolderId: !!companyData.driveFolderId,
      driveFolderId: companyData.driveFolderId,
    });

    if (!companyData.driveFolderId) {
      logger.warn(
        "ℹ️ driveFolderId не найден для компании, некуда загружать.",
        { companyId }
      );
      return res.status(412).json({
        error: "Company is not configured with a Google Drive folder ID.",
      });
    }

    logger.info("☁️ Обнаружен driveFolderId, загружаем на Google Drive", {
      companyId,
      driveFolderId: companyData.driveFolderId,
    });

    const safeName = decodeURIComponent(String(fileName));
    const driveFileName = `protected_${safeName}`;

    try {
      const fileId = await uploadToDrive(
        driveFileName,
        protectedBuf,
        companyData.driveFolderId,
        "application/pdf"
      );
      logger.info("✅ Защищённый PDF загружен на Google Drive", { fileId });
      return res.status(200).json({ success: true, fileId });
    } catch (driveError) {
      logger.error("❌ Ошибка при загрузке на Google Drive", {
        error:
          driveError instanceof Error ? driveError.message : String(driveError),
      });
      return res
        .status(500)
        .json({ error: "Failed to upload file to Google Drive." });
    }
  } catch (e) {
    const err =
      e instanceof Error
        ? {
            message: e.message,
            stack: e.stack?.split("\n").slice(0, 5).join("\n"),
          }
        : String(e);
    logger.error("❌ Ошибка createProtectedPdfHandler", { error: err });

    if (!res.headersSent) {
      res.status(500).json({ error: "Внутренняя ошибка сервера" });
    }
  }
};
