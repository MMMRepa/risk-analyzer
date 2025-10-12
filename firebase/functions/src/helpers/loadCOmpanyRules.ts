import { RiskRule } from "../analysis/types";
import { db } from "../firebase-config";

async function loadCompanyRules(companyId: string): Promise<RiskRule[]> {
  const snap = await db
    .collection("riskMatrixRules")
    .where("companyId", "==", companyId)
    .get();

  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as any),
  })) as RiskRule[];
}

export default loadCompanyRules;
