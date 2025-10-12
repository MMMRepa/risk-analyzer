import { db } from "../firebase-config";

async function updateFileStatus(
  filePath: string,
  status: string,
  analysisId: string,
  riskLevel: number
) {
  const q = await db
    .collection("uploadedFiles")
    .where("storagePath", "==", filePath)
    .limit(1)
    .get();

  if (!q.empty) {
    await q.docs[0].ref.update({
      status,
      analysisId,
      analyzedAt: new Date().toISOString(),
      finalRiskLevel: riskLevel,
    });
  }
}

export default updateFileStatus;
