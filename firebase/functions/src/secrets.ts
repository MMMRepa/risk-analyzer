import { defineSecret } from "firebase-functions/params";

// Имена — ровно как в Secret Manager
export const FIREBASE_PROJECT_ID = defineSecret("FIREBASE_PROJECT_ID");
export const FIREBASE_CLIENT_EMAIL = defineSecret("FIREBASE_CLIENT_EMAIL");
export const FIREBASE_PRIVATE_KEY = defineSecret("FIREBASE_PRIVATE_KEY");
export const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
export const GEMINI_API_KEY = defineSecret("GEMINI_API_KEY");
export const DOC2PDF_URL = defineSecret("DOC2PDF_URL");
export const PDF_PROTECTOR_URL = defineSecret("PDF_PROTECTOR_URL");

// Секрет для сервисного аккаунта Googl

export const ALL_SECRETS = [
  FIREBASE_PROJECT_ID,
  PDF_PROTECTOR_URL,
  FIREBASE_CLIENT_EMAIL,
  FIREBASE_PRIVATE_KEY,
  DOC2PDF_URL,
  OPENAI_API_KEY,
  GEMINI_API_KEY,
] as const;
