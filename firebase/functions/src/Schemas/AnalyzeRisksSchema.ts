import { z } from "genkit";

export const DomainEnum = z.enum([
  "ФІНАНСОВІ МАХІНАЦІЇ",
  "РОЗГОЛОШЕННЯ КОМЕРЦІЙНОЇ ІНФОРМАЦІЇ",
  "ТМЦ",
  "ПОТЕНЦІЙНІ ФАКТОРИ РИЗИКУ",
]);

const RiskAnalyzeSchema = z.object({
  results: z.array(
    z.object({
      ruleId: z.string(),
      domainFullName: DomainEnum.describe(
        "Дозволені назви частин ризику. Суворо одна з переліку."
      ),
      subdomain: z.string(),
      riskLevel: z.number().int().min(1).max(4),
      text: z.string().optional(),
      hasDeception: z.boolean().optional().default(false),
    })
  ),
});
export { RiskAnalyzeSchema };
