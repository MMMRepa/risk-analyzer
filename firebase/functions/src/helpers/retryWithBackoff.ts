import logger from "firebase-functions/logger";
async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  baseDelay: number = 1000
): Promise<T> {
  let lastError: Error;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error as Error;

      // Проверяем тип ошибки
      const isNetworkError =
        error instanceof Error &&
        (error.message.includes("fetch failed") ||
          error.message.includes("ENOTFOUND") ||
          error.message.includes("ECONNRESET") ||
          error.message.includes("timeout"));

      if (!isNetworkError || attempt === maxRetries) {
        throw error;
      }

      const delay = baseDelay * Math.pow(2, attempt); // Экспоненциальная задержка
      logger.warn(
        `⚠️ Попытка ${attempt + 1} неудачна, повтор через ${delay}ms`,
        {
          error: error.message,
          attempt: attempt + 1,
          maxRetries: maxRetries + 1,
        }
      );

      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError!;
}

export { retryWithBackoff };
