import { z } from "genkit";
import { DomainEnum, RiskAnalyzeSchema } from "../Schemas";

// Типы
type RiskAnalyze = z.infer<typeof RiskAnalyzeSchema>;
type Domain = z.infer<typeof DomainEnum>;
type RiskGroupKey = "tmc" | "info" | "finance" | "potentialrisks";
type RiskGroupScores = {
  tmc: 1 | 2 | 3 | 4;
  info: 1 | 2 | 3 | 4;
  finance: 1 | 2 | 3 | 4;
  potentialrisks: 1 | 2 | 3 | 4;
};

// Полный и строгий маппинг ваших доменных названий → ключей отчёта
const domainToGroup: Record<Domain, RiskGroupKey> = {
  "ФІНАНСОВІ МАХІНАЦІЇ": "finance",
  "РОЗГОЛОШЕННЯ КОМЕРЦІЙНОЇ ІНФОРМАЦІЇ": "info",
  ТМЦ: "tmc",
  "ПОТЕНЦІЙНІ ФАКТОРИ РИЗИКУ": "potentialrisks",
};

const clamp14 = (n: number): 1 | 2 | 3 | 4 =>
  n < 1 ? 1 : n > 4 ? 4 : (n as 1 | 2 | 3 | 4);

export function summarizeRiskGroups(data: RiskAnalyze): RiskGroupScores {
  const acc: Record<RiskGroupKey, number> = {
    tmc: 1,
    info: 1,
    finance: 1,
    potentialrisks: 1,
  };

  for (const r of data.results ?? []) {
    const key = domainToGroup[r.domainFullName as Domain]; // строго по enum
    const lvl = clamp14(r.riskLevel);
    if (lvl > acc[key]) acc[key] = lvl;
  }

  return {
    tmc: acc.tmc as 1 | 2 | 3 | 4,
    info: acc.info as 1 | 2 | 3 | 4,
    finance: acc.finance as 1 | 2 | 3 | 4,
    potentialrisks: acc.potentialrisks as 1 | 2 | 3 | 4,
  };
}
