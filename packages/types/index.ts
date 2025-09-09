// Типы доменов риска
export type RiskDomain =
  | "ТМЦ"
  | "ФИНАНСЫ"
  | "КІ"
  | "ИНФ"
  | "ПФР"
  | "ЭФФЕКТИВНОСТЬ";

export type RiskLevel = 1 | 2 | 3 | 4;

// Подкатегория риска из Excel матрицы
export interface RiskSubdomain {
  id: string;
  domain: RiskDomain;
  subdomain: string;
  domainFullName: string; // Сделаем обязательным для консистентности
  descriptionTemplate: string;
  descriptions: Partial<Record<RiskLevel, string>>;
}

// Доказательство из отчета
export interface Evidence {
  quote: string;
  loc: string;
  matchedLevel: RiskLevel;
}

// Матрица рисков компании (включает названия доменов)
export interface CompanyRiskMatrix {
  id: string;
  companyId: string;
  domain: RiskDomain;
  subdomain: string;
  level: RiskLevel;
  description: string;
  evidence: Evidence[];
  date: number;
}

// Сводка по отчету
export interface ReportSummary {
  id: string;
  companyId: string;
  analysisDate: number;
  analyzedBy: string;
  status: string;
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

// Расширенный тип для результатов анализа (содержит все данные из Firebase Function)
export interface DetailedReportSummary extends ReportSummary {
  fileName: string;
  filePath: string;
  originalId?: string; // Оригинальный ID из анализа (для справки)
  personInfo?: PersonInfo; // Информация о проверяемом лице
  analysisResults: Record<string, SubdomainScore & { ruleId: string }>; // Детальные результаты для фронтенда
  worstResults: SubdomainScore[]; // Отфильтрованные худшие результаты
  riskLevels: {
    level4: SubdomainScore[];
    level3: SubdomainScore[];
    level2: SubdomainScore[];
  };
  subdomainAnalyses: SubdomainScore[]; // Все анализы
  analysisDate: number;
  analyzedBy: string;
  status: string;
}

// Шаблон промпта для анализа
export const PROMPT_TEMPLATE = `Ваша задача - проанализировать отчет и выявить риски. Используйте матрицу рисков для оценки уровня риска.`;

// Дополнительные интерфейсы
export type UserRole = "admin" | "editor" | "viewer";
export type CheckType = "плановая" | "внеплановая" | "при приеме на работу";
export interface Person {
  id: string;
  name: string;
  // ... другие поля
}

export interface AppUser {
  uid: string;
  email: string;
  role: UserRole;
  companyId?: string;
  createdAt: number;
}
export interface Company {
  id: string;
  name: string;
  driveFolderId?: string;
  pdfPassword?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ReportInput {
  id: string;
  companyId: string;
  person: Person;
  meta: { checkType: CheckType; checkDate: string };
  rawPdfFileId?: string;
  rawText?: string;
  riskMatrixId: string;
}
