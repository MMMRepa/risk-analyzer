# Базовый образ с Node.js 22
FROM node:22-slim

# Устанавливаем qpdf
RUN apt-get update && apt-get install -y qpdf && rm -rf /var/lib/apt/lists/*

# Создаём рабочую директорию
WORKDIR /usr/src/app

# Копируем package.json и устанавливаем зависимости
COPY package*.json ./
RUN npm install --omit=dev

# Копируем исходный код
COPY . .

# Экспонируем порт для Cloud Run
EXPOSE 8080

# Запускаем приложение
CMD ["npm", "start"]
