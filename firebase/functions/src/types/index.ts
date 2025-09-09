// Типы доменов риска
export type RiskDomain =
  | "ТМЦ"
  | "ФИНАНСЫ"
  | "КІ"
  | "ИНФ"
  | "ПФР"
  | "ЭФФЕКТИВНОСТЬ";

export type RiskLevel = 1 | 2 | 3 | 4;

export interface MatrixRuleFromXlsx {
  id: string; // doc id
  domain: "ТМЦ" | "ФИНАНСЫ" | "ИНФ" | "ПФР"; // домен по листу
  subdomain: string; // "Кредити та борги", "Азартні ігри", ...
  descriptions: Partial<Record<RiskLevel, string>>; // тексты условий для 1..4
  flags?: { [col: string]: string | number | null }; // сырые X / баллы справа
  weightHint?: number | null; // если есть явный вес в таблице
}

export interface SubdomainScore {
  domain: RiskDomain;
  subdomain: string;
  group: 1 | 2 | 3 | 4;
  reason?: string;
}

export interface MatrixBookMeta {
  id: string;
  companyId?: string; // чью матрицу грузим
  sourceFileId?: string; // id файла в Drive (если будет)
  uploadedAt: number;
  sheetNames: string[];
}

// Enum для типов проверки
export enum CheckTypeEnum {
  SCREENING = "screening", // при приёме на работу
  PLANNED = "planned", // плановая проверка
  EXIT = "exit", // при увольнении
  INCIDENT = "incident", // служебное расследование
  CUSTOM = "custom", // любое другое
}

// Union type (для использования в TS и валидации)
export type CheckType =
  | "screening"
  | "planned"
  | "exit"
  | "incident"
  | "custom";

export interface MatrixItem {
  id: string;
  topic: string; // тема/домен (может совпадать с RiskDomain, но текстово)
  subtopic: string; // подтема
  description: string; // произвольная длина
}
export type MatrixState = MatrixItem[];

// Человек
export interface Person {
  fullName: string;
  position: string;
  org: string;
  phone?: string;
  email?: string;
  messengerLinks?: {
    whatsapp?: string;
    telegram?: string;
    signal?: string;
    viber?: string;
  };
}

export interface Company {
  id: string;
  name: string;
  driveFolderId?: string;
  createdAt: number;
  updatedAt: number;
}

export type UserRole = "admin" | "company_user";

export interface AppUser {
  uid: string;
  email: string;
  role: UserRole;
  companyId?: string;
  createdAt: number;
}

export interface ReportInput {
  id: string;
  companyId: string;
  person: Person;
  meta: {
    checkType: CheckType; // теперь это union type
    checkDate: string; // ISO-строка
  };
  rawPdfFileId?: string; // Drive file id исходника
  rawText?: string; // извлечённый текст
  riskMatrixId: string;
}

export interface SubdomainScore {
  domain: RiskDomain;
  subdomain: string;
  group: 1 | 2 | 3 | 4;
  reason?: string; // <=30 слов
}

export interface AggregatedDomain {
  domain: RiskDomain;
  group: 1 | 2 | 3 | 4;
  reasons?: string[]; // кратко, если group>=2
}

export interface ReportSummary {
  id: string; // reportId
  companyId: string;
  finalGroup: 1 | 2 | 3 | 4; // максимум по доменам
  domains: AggregatedDomain[];
  shortenedPdfFileId?: string; // защищённый/ограниченный PDF
}

// Новые типы для системы анализа отчетов
export interface UploadedFile {
  id: string;
  companyId: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  storageUrl: string;
  storagePath: string;
  uploadedAt: string;
  status: "uploaded" | "analyzing" | "completed" | "error";
}

export interface ReportAnalysis {
  id: string;
  companyId: string;
  fileName: string;
  finalRiskLevel: 1 | 2 | 3 | 4;
  summary: string;
  analysisDate: number;
  subdomainAnalyses?: SubdomainScore[];
}
