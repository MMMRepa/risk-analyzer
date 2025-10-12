export type RiskRule = {
  id: string;
  companyId: string;
  domainFullName: string; // напр. "ФІНАНСОВІ МАХІНАЦІЇ / ..." или "ІНФОРМАЦІЙНІ РИЗИКИ ..."
  subdomain: string;
  descriptions: Record<"1" | "2" | "3" | "4", string>;
};

export type CompanyPrompt = {
  template: string; // кастомный промпт
};
