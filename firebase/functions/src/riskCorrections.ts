import { onRequest } from "firebase-functions/v2/https";
import { db } from "./firebase-config";
import * as logger from "firebase-functions/logger";

export const updateRiskCorrection = onRequest(
  { cors: true },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed" });
      return;
    }

    try {
      const {
        reportId,
        companyId,
        ruleId,
        domain,
        subdomain,
        originalRiskLevel,
        correctedRiskLevel,
        reason,
        correctedBy,
      } = req.body;

      // Валидация обязательных полей
      if (!reportId || !companyId || !ruleId || !domain || !subdomain) {
        res.status(400).json({
          error: "Отсутствуют обязательные поля",
          required: ["reportId", "companyId", "ruleId", "domain", "subdomain"],
        });
        return;
      }

      if (
        typeof originalRiskLevel !== "number" ||
        typeof correctedRiskLevel !== "number" ||
        originalRiskLevel < 1 ||
        originalRiskLevel > 4 ||
        correctedRiskLevel < 1 ||
        correctedRiskLevel > 4
      ) {
        res.status(400).json({
          error: "Уровни риска должны быть числами от 1 до 4",
        });
        return;
      }

      const correctionId = `${reportId}_${ruleId}`;

      if (originalRiskLevel === correctedRiskLevel) {
        // Если уровни одинаковые, удаляем корректировку
        await db.collection("riskCorrections").doc(correctionId).delete();

        logger.info("🗑️ Корректировка удалена", {
          correctionId,
          reportId,
          ruleId,
          reason: "Уровни риска совпадают",
        });

        res.json({
          success: true,
          action: "deleted",
          correctionId,
        });
      } else {
        // Создаем или обновляем корректировку
        const correctionData = {
          reportId,
          companyId,
          ruleId,
          domain,
          subdomain,
          originalRiskLevel,
          correctedRiskLevel,
          reason: reason || null,
          correctedBy,
          correctedAt: new Date(),
          updatedAt: new Date(),
        };

        await db
          .collection("riskCorrections")
          .doc(correctionId)
          .set(correctionData, { merge: true });

        logger.info("✅ Корректировка сохранена", {
          correctionId,
          reportId,
          ruleId,
          originalLevel: originalRiskLevel,
          correctedLevel: correctedRiskLevel,
          correctedBy,
        });

        res.json({
          success: true,
          action: "saved",
          correctionId,
          data: correctionData,
        });
      }
    } catch (error) {
      logger.error("❌ Ошибка при сохранении корректировки", {
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });

      res.status(500).json({
        error: "Внутренняя ошибка сервера",
        details: error instanceof Error ? error.message : String(error),
      });
    }
  }
);

// Получение корректировок для отчета
export const getRiskCorrections = onRequest(
  { cors: true },
  async (req, res) => {
    if (req.method !== "GET") {
      res.status(405).json({ error: "Method not allowed" });
      return;
    }

    try {
      const reportId = req.query.reportId as string;

      if (!reportId) {
        res.status(400).json({
          error: "Параметр reportId обязателен",
        });
        return;
      }

      const correctionsSnapshot = await db
        .collection("riskCorrections")
        .where("reportId", "==", reportId)
        .get();

      const corrections = correctionsSnapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      }));

      logger.info("📄 Загружены корректировки", {
        reportId,
        count: corrections.length,
      });

      res.json({
        success: true,
        corrections,
        count: corrections.length,
      });
    } catch (error) {
      logger.error("❌ Ошибка при получении корректировок", {
        error: error instanceof Error ? error.message : String(error),
      });

      res.status(500).json({
        error: "Внутренняя ошибка сервера",
        details: error instanceof Error ? error.message : String(error),
      });
    }
  }
);
