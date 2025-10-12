import express from "express";
import { encrypt } from "node-qpdf2";
import fs from "fs";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

const app = express();
app.use(express.json({ limit: "100mb" }));

const SECRET_API_KEY = process.env.PDF_ENCRYPTION_API_KEY;

if (!SECRET_API_KEY) {
    console.error("❌ Критическая ошибка: Переменная окружения PDF_ENCRYPTION_API_KEY не установлена!");
    process.exit(1); // Завершаем работу, если ключ не задан
}

const apiKeyAuth = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    // Ожидаем заголовок в формате "Bearer <ваш_ключ>"
    const providedKey = authHeader && authHeader.split(' ')[1];
    console.log('Provided API Key:', providedKey); // Логируем предоставленный ключ для отладки
    console.log('Expected API Key:', SECRET_API_KEY.split(' ')[0]); // Логируем ожидаемый ключ для отладки
    if (providedKey && providedKey === SECRET_API_KEY.split(' ')[0]) {
        next(); // Ключ верный, продолжаем обработку запроса
    } else {
        res.status(401).json({ error: "Ошибка аутентификации: неверный или отсутствует API-ключ." });
    }
};

app.post("/protect", apiKeyAuth, async (req, res) => {
    let inputPath;
    let outputPath;
    try {
        const { password, fileBase64 } = req.body;
        if (!password || !fileBase64) {
            return res.status(400).json({ error: "Нужны password и fileBase64" });
        }

        inputPath = path.join(os.tmpdir(), `input-${Date.now()}.pdf`);
        outputPath = path.join(os.tmpdir(), `output-${Date.now()}.pdf`);

        fs.writeFileSync(inputPath, Buffer.from(fileBase64, "base64"));

        let encrypted = false;
        try {
            await encrypt({
                input: inputPath,
                output: outputPath,
                password,
                ownerPassword: password,
                keyLength: 256,
            });
            encrypted = true;
        } catch (e) {
            const msg = String(e?.message || e);
            console.warn("node-qpdf2 упал, пробую qpdf CLI:", msg);

            // Фолбэк: qpdf CLI с игнором предупреждений (код 3)
            const { stderr } = await execFileAsync("qpdf", [
                "--warning-exit-0",
                "--encrypt",
                password,
                password,
                "256",
                "--",
                inputPath,
                outputPath,
            ]);
            if (stderr) console.warn("qpdf warnings:", stderr);
            encrypted = true;
        }

        if (!encrypted || !fs.existsSync(outputPath)) {
            throw new Error("Не удалось создать зашифрованный PDF");
        }

        const protectedBuffer = fs.readFileSync(outputPath);
        res.setHeader("Content-Type", "application/pdf");
        res.send(protectedBuffer);

        fs.unlinkSync(inputPath);
        fs.unlinkSync(outputPath);
    } catch (err) {
        console.error("❌ Ошибка защиты PDF", err);
        res.status(500).json({ error: "Ошибка защиты PDF" });
    }
});

app.listen(process.env.PORT, () => {
    console.log(`🚀 PDF Protector listening on port ${process.env.PORT}`);
});
