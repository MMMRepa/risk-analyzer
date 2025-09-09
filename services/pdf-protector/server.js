import express from "express";
import { encrypt } from "node-qpdf2";
import fs from "fs";
import os from "os";
import path from "path";

const app = express();
app.use(express.json({ limit: "50mb" }));

app.post("/protect", async (req, res) => {
    try {
        const { password, fileBase64 } = req.body;
        if (!password || !fileBase64) {
            return res.status(400).json({ error: "Нужны password и fileBase64" });
        }

        const inputPath = path.join(os.tmpdir(), `input-${Date.now()}.pdf`);
        const outputPath = path.join(os.tmpdir(), `output-${Date.now()}.pdf`);

        fs.writeFileSync(inputPath, Buffer.from(fileBase64, "base64"));

        await encrypt({
            input: inputPath,
            output: outputPath,
            password,
            ownerPassword: password,
            keyLength: 256
        });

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

app.listen(8080, () => {
    console.log("🚀 PDF Protector listening on port 8080");
});
