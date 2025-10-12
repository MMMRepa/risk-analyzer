import express from "express";
import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";

const app = express();
app.use(express.json({ limit: "25mb" })); // при необходимости увеличь лимит

app.post("/convert", async (req, res) => {
    try {
        const { fileBase64, fileName, contentType } = req.body || {};
        if (!fileBase64) return res.status(400).json({ error: "fileBase64 required" });

        const buf = Buffer.from(fileBase64, "base64");

        // определяем расширение
        const extByName = (fileName || "").toLowerCase().match(/\.(docx|doc)$/)?.[0];
        const ext = extByName
            || (contentType === "application/msword" ? ".doc" : ".docx");

        if (!/\.docx?$/.test(ext)) {
            return res.status(415).json({ error: "Only .doc/.docx supported" });
        }

        const id = crypto.randomUUID();
        const inPath = path.join(os.tmpdir(), `${id}${ext}`);
        const outDir = os.tmpdir();
        const outPath = path.join(outDir, `${id}.pdf`);

        await fs.writeFile(inPath, buf);

        // Конвертация LibreOffice
        await new Promise((resolve, reject) => {
            execFile(
                "soffice",
                ["--headless", "--nologo", "--nofirststartwizard",
                    "--convert-to", "pdf", "--outdir", outDir, inPath],
                { timeout: 120000 },
                (err) => (err ? reject(err) : resolve())
            );
        });

        const pdf = await fs.readFile(outPath);
        res.setHeader("Content-Type", "application/pdf");
        res.send(pdf);

        // очистка
        try { await fs.unlink(inPath); } catch { }
        try { await fs.unlink(outPath); } catch { }
    } catch (e) {
        console.error("❌ convert error:", e);
        res.status(500).json({ error: "convert failed" });
    }
});

app.listen(process.env.PORT, () => {
    console.log("doc2pdf ready");
});
