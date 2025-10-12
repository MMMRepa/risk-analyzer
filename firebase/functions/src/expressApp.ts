import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import {
  protectPdf,
  downloadProtectedPdf,
  getAnalysisPrompt,
  updateAnalysisPrompt,
} from "./api/index";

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

app.use(cors(corsOptions));
app.use(helmet());

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 минут
  max: 1000, // лимит каждый IP до 1000 запросов за windowMs
  message: {
    error: "Слишком много запросов с этого IP, попробуйте позже.",
    retryAfter: "15 минут",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(limiter);

// Middleware для парсинга JSON
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

// Health check endpoint
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    service: "risk-analyzer-api",
    version: "1.0.0",
  });
});

// Корневой endpoint с информацией об API
app.get("/", (req, res) => {
  res.json({
    message: "Risk Analyzer API",
    version: "1.0.0",
    endpoints: {
      "/health": "GET - Проверка состояния сервиса",
      "/createpdf": "POST - Создание защищенного PDF",
      "/download-protected-pdf": "GET - Скачивание защищенного PDF",
      "/api/companies/:companyId/analysis-prompt":
        "GET/PUT - Управление промптами анализа",
    },
    documentation: "https://github.com/your-repo/risk-analyzer/docs/api",
  });
});

// PDF generation endpoint
app.post("/createpdf", protectPdf);

// PDF download endpoint
app.get("/download-protected-pdf", downloadProtectedPdf);

// Analysis Prompts API endpoints
app.get("/api/companies/:companyId/analysis-prompt", getAnalysisPrompt);
app.put("/api/companies/:companyId/analysis-prompt", updateAnalysisPrompt);

// 404 handler - используем middleware без маршрута
app.use((req, res, next) => {
  res.status(404).json({
    error: "Endpoint not found",
    message: `${req.method} ${req.originalUrl} не существует`,
    availableEndpoints: [
      "GET /health",
      "GET /",
      "POST /createpdf",
      "GET /download-protected-pdf",
      "GET /api/companies/:companyId/analysis-prompt",
      "PUT /api/companies/:companyId/analysis-prompt",
    ],
  });
});

// Error handler
app.use((err: any, req: any, res: any, next: any) => {
  console.error("API Error:", err);

  res.status(err.status || 500).json({
    error: "Internal Server Error",
    message:
      process.env.NODE_ENV === "development"
        ? err.message
        : "Что-то пошло не так",
    timestamp: new Date().toISOString(),
    requestId: req.headers["x-request-id"] || "unknown",
  });
});

export default app;
