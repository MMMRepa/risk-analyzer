import { db } from "../firebase-config";
import { RiskRule } from "./types";

export async function loadCompanyRules(companyId: string): Promise<RiskRule[]> {
  const snap = await db
    .collection("riskMatrixRules")
    .where("companyId", "==", companyId)
    .get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
}

// маппинг доменов в 4 группы вывода
export function toTopGroup(
  domainFullName: string
): "finance" | "information" | "factor" | "inventory" | undefined {
  const head = domainFullName.split("/")[0].split("(")[0].trim().toUpperCase();
  if (head.includes("ФІН") || head.includes("ФИН")) return "finance";
  if (head.includes("ІНФ") || head.includes("ИНФ") || head.includes("КІ"))
    return "information";
  if (head.includes("ТМЦ") || head.includes("ТМЦ")) return "inventory";
  if (
    head.includes("ПЕРСОН") ||
    head.includes("ПФР") ||
    head.includes("FACTOR")
  )
    return "factor";
  return undefined;
}
