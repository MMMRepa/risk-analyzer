// Локальные типы для Firebase Functions
// Скопированы из packages/types для избежания зависимостей

export type RiskDomain =
  | "ТМЦ"
  | "ФИНАНСЫ"
  | "КІ"
  | "ИНФ"
  | "ПФР"
  | "ЭФФЕКТИВНОСТЬ";

export type RiskLevel = 1 | 2 | 3 | 4;

// Доказательство из отчета
export interface Evidence {
  quote: string;
  loc: string;
  matchedLevel: RiskLevel;
}

// Оценка поддомена
export interface SubdomainScore {
  domain: RiskDomain;
  subdomain: string;
  group: 1 | 2 | 3 | 4;
  reason?: string;
  hasDeception?: boolean;
  evidence?: Evidence[];
}

// Агрегированный домен для сводки
export interface AggregatedDomain {
  domain: RiskDomain;
  group: 1 | 2 | 3 | 4;
  reasons?: string[];
}

// Сводка по отчету
export interface ReportSummary {
  id: string;
  companyId: string;
  analysisDate: number;
  analyzedBy: string;
  status: string;
  finalGroup: 1 | 2 | 3 | 4;
  domains: AggregatedDomain[];
  overallAnalysis?: {
    criticalIssues: string[];
    summary: string;
    conclusion: string;
  };
}

// Информация о проверяемом лице из документа
export interface PersonInfo {
  fullName: string;
  birthDate: string;
  documentType: string;
  documentNumber: string;
  issueDate: string;
  expiryDate: string;
  nationality: string;
}

// Расширенный тип для результатов анализа
export interface DetailedReportSummary extends ReportSummary {
  fileName: string;
  filePath: string;
  originalId?: string;
  personInfo?: PersonInfo;
  analysisResults: Record<string, SubdomainScore & { ruleId: string }>;
  worstResults: SubdomainScore[];
  riskLevels: {
    level4: SubdomainScore[];
    level3: SubdomainScore[];
    level2: SubdomainScore[];
  };
  subdomainAnalyses: SubdomainScore[];
}
