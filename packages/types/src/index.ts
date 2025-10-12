// Типы доменов риска
export type RiskDomain =
  | "ТМЦ"
  | "ФИНАНСЫ"
  | "КІ"
  | "ИНФ"
  | "ПФР"
  | "ЭФФЕКТИВНОСТЬ";

export type RiskLevel = 1 | 2 | 3 | 4;

// Полные названия доменов риска (редактируемые)
export interface RiskDomainInfo {
  domain: RiskDomain;
  fullName: string; // Полное название, которое можно редактировать
  description?: string; // Описание домена
}

// Стандартные названия доменов
export const DEFAULT_DOMAIN_NAMES: Record<RiskDomain, string> = {
  ТМЦ: "Товарно-материальные ценности",
  ФИНАНСЫ: "Финансовые риски",
  КІ: "Конфиденциальная информация",
  ИНФ: "Информационные риски",
  ПФР: "Персонально-финансовые риски",
  ЭФФЕКТИВНОСТЬ: "Эффективность деятельности",
};

// Полные названия доменов риска для отчетов
export const DOMAIN_FULL_NAMES: Record<RiskDomain, string> = {
  ТМЦ: "МАХІНАЦІЇ З МАЙНОМ",
  ФИНАНСЫ: "ФІНАНСОВІ МАХИНАЦІЇ",
  КІ: "РОЗГОЛОШЕННЯ КОМЕРЦІЙНОЇ ІНФОРМАЦІЇ",
  ИНФ: "РОЗГОЛОШЕННЯ КОМЕРЦІЙНОЇ ІНФОРМАЦІЇ", // Для обратной совместимости
  ПФР: "ПОТЕНЦІЙНІ ФАКТОРИ РИЗИКУ",
  ЭФФЕКТИВНОСТЬ: "ОПЕРАЦІЙНА ЕФЕКТИВНІСТЬ",
};

// Подкатегория риска из Excel матрицы
export interface RiskSubdomain {
  id: string;
  domain: RiskDomain;
  subdomain: string;
  domainFullName?: string;
  descriptionTemplate: string;
  descriptions: Partial<Record<RiskLevel, string>>;
}

// Матрица рисков компании (включает названия доменов)
export interface CompanyRiskMatrix {
  id?: string;
  companyId: string;
  domainNames: Record<RiskDomain, string>; // Кастомные названия доменов
  subdomains: RiskSubdomain[];
  createdAt: any;
  updatedAt: any;
}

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

// Информация о проверяемом лице из документа
export interface PersonInfo {
  fullName?: string; // ФИО человека
  position?: string; // Должность
  company?: string; // Компания/организация
  checkType?: string; // Тип проверки
  checkDate?: string; // Дата проверки
  birthYear?: number; // Год рождения
  researchDateTime?: string; // Время и дата исследования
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

export interface WhatsAppGroup {
  id: string;
  name: string;
  groupId: string; // WhatsApp Group ID
  description?: string;
  isActive: boolean;
}

export interface Company {
  id: string;
  name: string;
  description?: string;
  driveFolderId?: string;
  pdfPassword?: string; // Стандартный пароль для защищенных PDF
  whatsappGroups: WhatsAppGroup[]; // Группы WhatsApp для уведомлений
  defaultWhatsAppGroupId?: string; // ID группы по умолчанию
  settings?: {
    autoNotifications: boolean; // автоматические уведомления
    requireApproval: boolean; // требовать подтверждение отправки
  };
  createdAt: number;
  updatedAt: number;
}

export interface CreateCompanyInput {
  name: string;
  description?: string;
  pdfPassword?: string;
  whatsappGroups?: Omit<WhatsAppGroup, "id">[];
  defaultWhatsAppGroupId?: string;
  settings?: Company["settings"];
}

export interface UpdateCompanyInput {
  name?: string;
  description?: string;
  pdfPassword?: string;
  whatsappGroups?: WhatsAppGroup[];
  defaultWhatsAppGroupId?: string;
  settings?: Company["settings"];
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

export interface FinalReportData {
  personInfo: {
    companyName: string;
    fullName: string;
    checkDate: string;
  };
  reportSummary: {
    overallRiskLevel: 1 | 2 | 3 | 4;
    keyresult: string;
  };
  themerating: {
    level1: number;
    level2: number;
    level3: number;
    level4: number;
  };
  riskdescription: string;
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
  summary?: string; // AI-анализ общего состояния домена
  keyIssues?: string[]; // ключевые проблемы по домену
}

// Структура упрощенного анализа
export interface OverallAnalysis {
  summary: string; // Общий вывод
  criticalIssues: string[]; // Список критических нарушений
  conclusion: string; // Краткое заключение
}

export interface ReportSummary {
  id: string; // reportId
  companyId: string;
  finalGroup: 1 | 2 | 3 | 4; // максимум по доменам
  domains: AggregatedDomain[];
  overallAnalysis?: string | OverallAnalysis; // общий анализ всего отчета - строка для обратной совместимости или объект для нового формата
  shortenedPdfFileId?: string; // защищённый/ограниченный PDF
}

// Новые типы для системы анализа отчетов
export type FileStatus = "uploaded" | "analyzing" | "completed" | "error";

export interface UploadedFile {
  id: string;
  companyId: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  storagePath: string;
  uploadedAt: string;
  status: FileStatus;
}

// Русские переводы статусов файлов
export const FILE_STATUS_LABELS: Record<FileStatus, string> = {
  uploaded: "загружен",
  analyzing: "анализируется",
  completed: "завершен",
  error: "ошибка",
};

export interface ReportAnalysis {
  id: string;
  companyId: string;
  fileName: string;
  finalRiskLevel: 1 | 2 | 3 | 4;
  summary: string;
  analysisDate: number;
  subdomainAnalyses?: SubdomainScore[];
}

// Расширенный тип для результатов анализа (содержит все данные из Firebase Function)
export interface DetailedReportSummary extends ReportSummary {
  fileName: string;
  filePath: string;
  originalId?: string; // Оригинальный ID из анализа (для справки)
  personInfo?: PersonInfo; // Информация о проверяемом лице
  analysisResults: Record<string, any>; // Детальные результаты для фронтенда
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
export interface AnalysisPromptTemplate {
  id?: string;
  companyId: string;
  template: string;
  createdAt: any;
  updatedAt: any;
}
