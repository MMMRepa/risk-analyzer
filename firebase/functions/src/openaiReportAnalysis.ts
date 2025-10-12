import { StorageObjectData } from "firebase-functions/storage";
import * as logger from "firebase-functions/logger";
import {
  buildAnalyzePromptGlobal,
  getAnalysisPromptForCompany,
  getSignedUrl,
  loadCompanyRules,
  resolveCompanyId,
  retryWithBackoff,
  updateFileStatus,
} from "./helpers";
import { convertOfficeToPdfInBucket, isOfficeDoc } from "./drive";
import { db, getGenkitAI } from "./firebase-config";
import {
  ConclusionExplainPrompt,
  PersonDataAnalyzer,
  SummaryPrompt,
} from "./prompts";
import { RiskAnalyzeSchema, ShortenedPersonInfoSchema } from "./Schemas";
import { FinalReportData } from "@risk-analyzer/types";
import { summarizeRiskGroups } from "./helpers/summarizeRiskGroup";

async function analyzeReport(event: { data: StorageObjectData }) {
  const startTime = Date.now();
  //getting file path
  let personInfo: any = null;
  let finalReportData: FinalReportData = {
    personInfo: { companyName: "", fullName: "", checkDate: "" },
    reportSummary: {
      overallRiskLevel: 1,
      keyresult: "",
    },
    themerating: { tmc: 1, info: 1, finance: 1, potentialrisks: 1 },

    riskexplanation: "",
  };
  const obj = event.data;
  const filePath = obj.name;
  const fileName = filePath?.split("/").pop() || "unknown";
  const contentType = obj.contentType || "";
  const ai = getGenkitAI();

  if (!filePath) {
    logger.warn("❌ Файл не найден — выходим");
    return;
  }

  const companyId = resolveCompanyId(obj);

  if (!companyId) {
    logger.error("❌ companyId не найден в пути/метаданных", {
      filePath,
      metadata: obj.metadata,
    });
    return;
  }

  const rules = await loadCompanyRules(companyId);
  if (!rules.length) {
    logger.warn("⚠️ Матрица рисков пуста", { companyId, filePath });
    return;
  }

  try {
    await updateFileStatus(filePath, "analyzing", "", 1);
    logger.info("📋 Статус файла обновлен на 'analyzing'", { filePath });
  } catch (statusError) {
    logger.warn("⚠️ Не удалось обновить статус файла", {
      filePath,
      error: String(statusError),
    });
  }

  let analysisPath = filePath;
  try {
    if (isOfficeDoc(contentType, filePath)) {
      logger.info("🔄 Обнаружен DOC/DOCX — конвертируем в PDF перед анализом", {
        filePath,
        contentType,
      });
      const conversionResult = await convertOfficeToPdfInBucket(
        filePath,
        contentType
      );
      analysisPath = conversionResult.pdfPath;
    }

    const mediaUrl = await getSignedUrl(analysisPath);

    const freshMedia = async () => ({
      media: { url: await getSignedUrl(analysisPath) },
    });

    const personResp = await retryWithBackoff(
      async () => {
        return await ai.generate({
          prompt: [await freshMedia(), { text: PersonDataAnalyzer }],
          output: { schema: ShortenedPersonInfoSchema },
        });
      },
      2,
      1500
    );

    personInfo = personResp.output;
    finalReportData.personInfo = personInfo;
    const companyPrompt = await getAnalysisPromptForCompany(companyId);
    const analyzePrompt = buildAnalyzePromptGlobal(companyPrompt, rules);

    const analyzeResp = await retryWithBackoff(
      async () => {
        return await ai.generate({
          prompt: [{ media: { url: mediaUrl } }, { text: analyzePrompt }],
          output: { schema: RiskAnalyzeSchema },
        });
      },
      3,
      3000
    );

    const out = analyzeResp.output;
    if (!out || !Array.isArray(out.results)) {
      throw new Error("Модель не вернула корректный JSON (results)");
    }

    const ResultsByGroup = summarizeRiskGroups(out);
    finalReportData.themerating = ResultsByGroup;

    const FinalRating = Math.max(
      ResultsByGroup.finance,
      ResultsByGroup.info,
      ResultsByGroup.tmc,
      ResultsByGroup.potentialrisks
    );
    finalReportData.reportSummary = {
      overallRiskLevel: Number(FinalRating) as 1 | 2 | 3 | 4,
      keyresult: "",
    };

    const explainResp = await retryWithBackoff(
      async () => {
        return await ai.generate({
          prompt: [
            { media: { url: mediaUrl } },
            { text: ConclusionExplainPrompt },
            { text: `Матрица рисков: ${JSON.stringify(rules)}` },
            { text: `Результаты анализа: ${JSON.stringify(out.results)}` },
          ],
        });
      },
      2,
      2500
    );

    const explanation = explainResp.output;

    finalReportData.riskexplanation = explanation;

    const summaryResp = await retryWithBackoff(
      async () => {
        return await ai.generate({
          prompt: [
            { media: { url: mediaUrl } },
            { text: SummaryPrompt },
            { text: `Матрица рисков: ${JSON.stringify(rules)}` },
            { text: `Результаты анализа: ${JSON.stringify(out.results)}` },
          ],
        });
      },
      2,
      2500
    );

    const summary = summaryResp.output;

    finalReportData.reportSummary.keyresult = summary;

    const analysisResult = {
      ...finalReportData,
      fileName,
      filePath,
      personInfo,
      analysisDate: Date.now(),
      status: "completed",
    };

    const docRef = await db.collection("reportSummaries").add(analysisResult);
    const actualDocId = docRef.id;

    await updateFileStatus(
      filePath,
      "completed",
      actualDocId,
      finalReportData.reportSummary.overallRiskLevel
    );

    logger.info("🎉 Анализ завершён", {
      docId: actualDocId,
      fileName,
      finalGroup: finalReportData.reportSummary.overallRiskLevel,
      tookMs: Date.now() - startTime,
    });
  } catch (error) {
    logger.error("❌ Ошибка анализа отчёта:", {
      filePath,
      error: String(error),
    });

    try {
      await updateFileStatus(filePath, "error", "", 1);
    } catch (statusError) {
      logger.warn("⚠️ Не удалось обновить статус файла на 'error'", {
        filePath,
        error: String(statusError),
      });
    }
  }
}
