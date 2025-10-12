import { RiskRule } from "../analysis/types";

function buildRulesSection(rules: RiskRule[]) {
  // Каждое правило: только то, что нужно модели
  // Правило: поле «domainFullName | subdomain | descriptions.1..4»
  const lines: string[] = [];
  for (const r of rules) {
    const d1 = r.descriptions?.["1"] || "";
    const d2 = r.descriptions?.["2"] || "";
    const d3 = r.descriptions?.["3"] || "";
    const d4 = r.descriptions?.["4"] || "";
    lines.push(
      [
        `- ruleId: ${r.id}`,
        `  domain: ${r.domainFullName}`,
        `  subdomain: ${r.subdomain}`,
        `  level1: ${d1}`,
        `  level2: ${d2}`,
        `  level3: ${d3}`,
        `  level4: ${d4}`,
      ].join("\n")
    );
  }
  return `ПРАВИЛА (подчасти риска):\n${lines.join("\n")}`;
}

// Генерим единый промпт
function buildAnalyzePromptGlobal(companyPrompt: string, rules: RiskRule[]) {
  return [
    companyPrompt.trim(),
    "",
    buildRulesSection(rules),
    "",
    "ФОРМАТ ОТВЕТА",
    "Верни строго JSON по схеме AnalyzeSchema (results[] по каждому ruleId).",
  ].join("\n");
}

export { buildAnalyzePromptGlobal };
