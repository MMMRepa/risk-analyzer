// firebaseInit.ts
import * as admin from "firebase-admin";
import { googleAI } from "@genkit-ai/googleai";
import { genkit } from "genkit";

if (!admin.apps.length) {
  admin.initializeApp({
    storageBucket:
      process.env.STORAGE_BUCKET || "risk-analyzer-18260.firebasestorage.app",
  });
}
export const db = admin.firestore();
db.settings({ ignoreUndefinedProperties: true });
export const auth = admin.auth();
export const bucket = admin.storage().bucket();

let aiInstance: ReturnType<typeof genkit> | null = null;

export function getGenkitAI() {
  if (!aiInstance) {
    aiInstance = genkit({
      plugins: [googleAI({ apiKey: process.env.GEMINI_API_KEY_SECRET })],
      model: googleAI.model("gemini-2.5-pro"),
    });
  }
  return aiInstance;
}
