import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { onRequest } from "firebase-functions/v2/https";
import { ALL_SECRETS, GEMINI_API_KEY } from "./secrets";
import { onObjectFinalized } from "firebase-functions/storage";
import { analyzeReportLogic } from "./reportAnalysisAdvanced";
import { createProtectedPdfHandler } from "./pdfProtection";
import { getAnalysisPrompt, updateAnalysisPrompt } from "./promptManagement";

// Создаем Express приложение
const app = express();

// Настройка CORS
const corsOptions = {
  origin: ["*"],
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "Accept",
    "Origin",
  ],
  credentials: true,
  maxAge: 86400, // 24 часа
};

// Применяем middleware
app.use(cors(corsOptions));
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "https:"],
      },
    },
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true,
    },
  })
);

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 минут
  max: 100, // максимум 100 запросов на IP за 15 минут
  message: {
    error: "Слишком много запросов с этого IP, попробуйте позже",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(limiter);

// Более строгий лимит для анализа
const analysisLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 минут
  max: 10, // максимум 10 анализов за 10 минут
  message: {
    error: "Превышен лимит анализов, попробуйте позже",
  },
});

// Парсинг JSON
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Middleware для логирования
app.use((req: any, res: any, next: any) => {
  console.log(`${req.method} ${req.path}`, {
    timestamp: new Date().toISOString(),
    userAgent: req.get("User-Agent"),
  });
  next();
});

// app.post("/analyze-report", analysisLimiter, analyzeOnUpload);

// Health check endpoint
app.get("/health", (req: any, res: any) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    version: "1.0.0",
  });
});

// PDF generation endpoint
app.post("/createpdf", createProtectedPdfHandler);

// Analysis Prompts API endpoints
app.get("/api/companies/:companyId/analysis-prompt", getAnalysisPrompt);
app.put("/api/companies/:companyId/analysis-prompt", updateAnalysisPrompt);

export const api = onRequest(
  {
    secrets: Object.values(ALL_SECRETS),
    cors: true,
    timeoutSeconds: 540,
    memory: "1GiB",
  },
  app
);

export const analyzeOnUpload = onObjectFinalized(
  {
    region: "us-east1",
    memory: "1GiB",
    timeoutSeconds: 540,
    secrets: [GEMINI_API_KEY],
  },
  analyzeReportLogic
);
