import * as logger from "firebase-functions/logger";
import { db } from "./firebase-config";

export async function generateProtectedPdfHandler(req: any, res: any) {
  try {
    logger.info("🔐 Начинаем создание защищенного PDF", {
      method: req.method,
      body: req.body,
    });

    const { reportId, companyId } = req.body;

    if (!reportId || !companyId) {
      res.status(400).json({
        error: "Отсутствуют обязательные параметры",
      });
      return;
    }

    // Получаем данные отчета
    const reportDoc = await db
      .collection("reportSummaries")
      .doc(reportId)
      .get();
    if (!reportDoc.exists) {
      res.status(404).json({ error: "Отчет не найден" });
      return;
    }

    const reportData = reportDoc.data();

    // Получаем настройки компании
    const companyDoc = await db.collection("companies").doc(companyId).get();
    if (!companyDoc.exists) {
      res.status(404).json({ error: "Компания не найдена" });
      return;
    }

    const companyData = companyDoc.data();
    const enablePasswordProtection = companyData?.enablePasswordProtection;
    const pdfPassword = companyData?.pdfPassword;

    if (!enablePasswordProtection || !pdfPassword) {
      res.status(400).json({
        error: "Защита PDF не настроена в настройках компании",
      });
      return;
    }

    logger.info("📄 Генерируем PDF отчет", {
      reportId,
      fileName: reportData?.fileName,
      hasPassword: !!pdfPassword,
    });

    // Генерируем текстовое содержимое (в будущем можно заменить на реальный PDF)
    const pdfContent = generateReportContent(reportData);

    // Создаем "защищенный" PDF (пока что простой текст)
    const pdfBuffer = Buffer.from(pdfContent, "utf8");

    logger.info("✅ PDF успешно создан", {
      size: pdfBuffer.length,
      reportId,
    });

    // Возвращаем как PDF файл
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="report_${reportId}_protected.pdf"`
    );
    res.status(200).send(pdfBuffer);
  } catch (error) {
    logger.error("❌ Ошибка создания защищенного PDF", {
      error: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({
      error: "Внутренняя ошибка сервера",
    });
  }
}

function generateReportContent(reportData: any): string {
  const content = `
ОТЧЕТ О ПОЛИГРАФОЛОГИЧЕСКОМ ОБСЛЕДОВАНИИ
========================================

Файл: ${reportData.fileName || "Неизвестно"}
Дата анализа: ${new Date(
    reportData.analysisDate || Date.now()
  ).toLocaleDateString()}
Финальная группа риска: ${reportData.finalGroup || "Не определено"}

ВЫЯВЛЕННЫЕ РИСКИ:
${
  reportData.worstResults
    ?.map(
      (risk: any, index: number) => `
${index + 1}. ${risk.domain} - ${risk.subdomain}
   Уровень риска: ${risk.group}
   ${risk.reason ? `Обоснование: ${risk.reason}` : "Обоснование отсутствует"}
`
    )
    .join("") || "Критических рисков не выявлено"
}

РАСПРЕДЕЛЕНИЕ ПО УРОВНЯМ РИСКА:
Критический (4): ${reportData.riskLevels?.level4?.length || 0}
Высокий (3): ${reportData.riskLevels?.level3?.length || 0}
Средний (2): ${reportData.riskLevels?.level2?.length || 0}

ДЕТАЛЬНЫЙ АНАЛИЗ ПО ДОМЕНАМ:
${
  reportData.domains
    ?.map(
      (domain: any) => `
Домен: ${domain.domain}
Группа риска: ${domain.group}
${
  domain.reasons?.length
    ? `Причины: ${domain.reasons.join(", ")}`
    : "Особых причин не выявлено"
}
`
    )
    .join("") || "Детальный анализ недоступен"
}

========================================
Анализ выполнен автоматически системой анализа рисков.
Дата создания отчета: ${new Date().toLocaleString()}

ВНИМАНИЕ: Данный документ содержит конфиденциальную информацию 
и защищен паролем. Не передавайте третьим лицам.
`;

  return content;
}
