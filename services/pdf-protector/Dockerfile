# Node.js + qpdf
FROM node:22-slim

# Установим qpdf
RUN apt-get update && apt-get install -y qpdf && rm -rf /var/lib/apt/lists/*

# Рабочая директория
WORKDIR /usr/src/app

# Установим зависимости
COPY package*.json ./
RUN npm install --omit=dev

# Копируем код
COPY . .

# Cloud Run слушает порт 8080
EXPOSE 8080

CMD ["node", "server.js"]
