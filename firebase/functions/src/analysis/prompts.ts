import { db } from "../firebase-config";
import { RiskRule } from "./types";
import * as logger from "firebase-functions/logger";

const DEFAULT_ANALYZE_PROMPT = `
РОЛЬ: Ты аналитик рисков. Используй матрицу правил (подчасти) и текст отчёта.
ЗАДАЧА: 
1) Для КАЖДОЙ подчасти оцени риск 1..4 и коротко обоснуй (если >1).
2) Для групп (finance, information, factor, inventory) возьми МАКСИМУМ из подчастей.
3) Сформируй personInfo из текста (если доступно).

ВЕРНИ строго JSON с ключами:
- personInfo { researchDateTime, company, birthDate, checkType, fullName, checkDate }
- groupsrating { finance, information, factor, inventory } // числа 1..4
- reasoning  // краткое объяснение, где самые серьёзные
- conclusion // развёрнутый вывод (2–4 абзаца, без маркировки)

Не придумывай факты — опирайся только на текст файла.
`;

export async function getCompanyPrompt(companyId: string): Promise<string> {
  try {
    const q = await db
      .collection("analysisPrompts")
      .where("companyId", "==", companyId)
      .limit(1)
      .get();
    if (!q.empty) {
      const { template } = q.docs[0].data() as { template?: string };
      if (template?.trim()) return template;
    }
  } catch (e) {
    logger.warn("analysisPrompts load failed, using default", { e: String(e) });
  }
  return DEFAULT_ANALYZE_PROMPT;
}

export function buildRulesSection(rules: RiskRule[]) {
  const lines = rules.map((r) =>
    [
      `- ruleId: ${r.id}`,
      `  domain: ${r.domainFullName}`,
      `  sub: ${r.subdomain}`,
      `  level1: ${r.descriptions?.["1"] || ""}`,
      `  level2: ${r.descriptions?.["2"] || ""}`,
      `  level3: ${r.descriptions?.["3"] || ""}`,
      `  level4: ${r.descriptions?.["4"] || ""}`,
    ].join("\n")
  );
  return `ПРАВИЛА (подчасти риска):\n${lines.join("\n")}`;
}

export function buildAnalyzePrompt(companyPrompt: string, rules: RiskRule[]) {
  return [
    companyPrompt.trim(),
    "",
    buildRulesSection(rules),
    "",
    "ФОРМАТ ОТВЕТА: ровно как описано (JSON). Без текста вне JSON.",
  ].join("\n");
}
