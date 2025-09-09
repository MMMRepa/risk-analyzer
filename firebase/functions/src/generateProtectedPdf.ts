import { onRequest } from "firebase-functions/v2/https";
import { bucket } from "./firebase-config";
import * as logger from "firebase-functions/logger";
import * as crypto from "crypto";

// Firebase Function для создания защищенного PDF из исходного файла
export const generateProtectedPdf = onRequest(
  {
    cors: true,
    timeoutSeconds: 300,
    memory: "1GiB",
  },
  async (req, res) => {
    try {
      logger.info("🔐 Начинаем создание защищенного PDF из исходного файла", {
        method: req.method,
        hasBody: !!req.body,
      });

      if (req.method !== "POST") {
        res.status(405).json({ error: "Method not allowed" });
        return;
      }

      const { sourceFileId, password, fileName, companyId } = req.body;

      if (!sourceFileId || !password || !fileName) {
        res.status(400).json({
          error:
            "Отсутствуют обязательные параметры: sourceFileId, password, fileName",
        });
        return;
      }

      logger.info("📄 Загружаем исходный PDF файл", {
        sourceFileId,
        fileName,
        companyId,
      });

      // Скачиваем исходный PDF файл из Storage
      const sourceFile = bucket.file(`reports/${companyId}/${sourceFileId}`);
      const [sourceExists] = await sourceFile.exists();

      if (!sourceExists) {
        res.status(404).json({
          error: "Исходный PDF файл не найден",
        });
        return;
      }

      // Получаем данные исходного файла
      const [sourceBuffer] = await sourceFile.download();

      logger.info("🔒 Создаем защищенную версию PDF", {
        originalSize: sourceBuffer.length,
        fileName,
      });

      // Создаем защищенную версию PDF с паролем
      const protectedPdfBuffer = await createPasswordProtectedPdf(
        sourceBuffer,
        password
      );

      logger.info("✅ Защищенный PDF успешно создан", {
        originalSize: sourceBuffer.length,
        protectedSize: protectedPdfBuffer.length,
        fileName,
      });

      // Устанавливаем правильные заголовки для зашифрованного файла
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="encrypted_${fileName}.enc"`
      );
      res.setHeader("Content-Length", protectedPdfBuffer.length);
      res.status(200).send(protectedPdfBuffer);
    } catch (error) {
      logger.error("❌ Ошибка создания защищенного PDF", { error });
      res.status(500).json({
        error: "Внутренняя ошибка сервера",
      });
    }
  }
);

// Функция для создания зашифрованной версии PDF файла
async function createPasswordProtectedPdf(
  sourceBuffer: Buffer,
  password: string
): Promise<Buffer> {
  try {
    // Создаем криптографический ключ из пароля
    const key = crypto.scryptSync(password, "salt", 32);
    const iv = crypto.randomBytes(16);

    // Шифруем содержимое файла
    const cipher = crypto.createCipher("aes-256-cbc", key);
    let encrypted = cipher.update(sourceBuffer);
    encrypted = Buffer.concat([encrypted, cipher.final()]);

    // Создаем заголовок с информацией о шифровании
    const header = Buffer.from(`ENCRYPTED_PDF:${iv.toString("hex")}:`, "utf8");

    // Объединяем заголовок с зашифрованными данными
    const protectedBuffer = Buffer.concat([header, encrypted]);

    logger.info("🔐 PDF файл успешно зашифрован", {
      originalSize: sourceBuffer.length,
      encryptedSize: protectedBuffer.length,
    });

    return protectedBuffer;
  } catch (error) {
    logger.error("❌ Ошибка шифрования PDF", { error });
    throw new Error("Не удалось зашифровать PDF файл");
  }
}

// Справочная функция для расшифровки (не используется в API)
function decryptProtectedPdf(
  encryptedBuffer: Buffer,
  password: string
): Buffer {
  try {
    // Извлекаем заголовок
    const headerEnd = encryptedBuffer.indexOf(":", 20); // Ищем второе двоеточие
    const header = encryptedBuffer.slice(0, headerEnd + 1).toString("utf8");
    const ivHex = header.split(":")[1];
    const iv = Buffer.from(ivHex, "hex");

    // Извлекаем зашифрованные данные
    const encrypted = encryptedBuffer.slice(headerEnd + 1);

    // Создаем ключ и расшифровываем
    const key = crypto.scryptSync(password, "salt", 32);
    const decipher = crypto.createDecipher("aes-256-cbc", key);
    let decrypted = decipher.update(encrypted);
    decrypted = Buffer.concat([decrypted, decipher.final()]);

    return decrypted;
  } catch (error) {
    throw new Error("Неверный пароль или поврежденный файл");
  }
}
