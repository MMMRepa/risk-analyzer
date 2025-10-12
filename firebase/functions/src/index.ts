import { onRequest } from "firebase-functions/v2/https";
import { onObjectFinalized } from "firebase-functions/storage";
import * as admin from "firebase-admin";

// Импорты секретов и конфигурации
import {
  ALL_SECRETS,
  DOC2PDF_URL,
  GEMINI_API_KEY,
  PDF_PROTECTOR_URL,
} from "./secrets";

// Импорты модулей
import expressApp from "./expressApp";
import { analyzeReportLogic } from "./storage/index";

// Экспорт всех функций из модулей
export * from "./auth/index";
export * from "./api/index";
export * from "./storage/index";

// Firebase Admin инициализируется в firebase-config.ts

// Экспорт главного API как HTTPS функции
// export const api = onRequest(
//   {
//     secrets: Object.values(ALL_SECRETS),
//     cors: true,
//     timeoutSeconds: 540,
//     memory: "1GiB",
//   },
//   expressApp
// );

// Экспорт триггера для анализа загруженных файлов
// export const analyzeOnUpload = onObjectFinalized(
//   {
//     region: "us-east1",
//     memory: "1GiB",
//     timeoutSeconds: 540,
//     secrets: [GEMINI_API_KEY, PDF_PROTECTOR_URL, DOC2PDF_URL],
//     eventFilters: {},
//   },
//   analyzeReportLogic
// );
