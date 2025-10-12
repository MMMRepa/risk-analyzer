FROM node:20-bookworm

# LibreOffice + базовые шрифты (кириллица включена)
RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-writer libreoffice-core libreoffice-calc libreoffice-impress \
    fonts-dejavu fonts-liberation fonts-noto-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server.js"]
