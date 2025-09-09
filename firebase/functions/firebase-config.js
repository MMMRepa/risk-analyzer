"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ai = exports.bucket = exports.auth = exports.db = void 0;
// firebaseInit.ts
const admin = require("firebase-admin");
const googleai_1 = require("@genkit-ai/googleai");
const genkit_1 = require("genkit");
const secrets_1 = require("./src/secrets");
if (!admin.apps.length) {
    admin.initializeApp();
}
exports.db = admin.firestore();
exports.db.settings({ ignoreUndefinedProperties: true });
exports.auth = admin.auth();
exports.bucket = admin.storage().bucket();
exports.ai = (0, genkit_1.genkit)({
    plugins: [(0, googleai_1.googleAI)({ apiKey: secrets_1.GEMINI_API_KEY.value() })],
    model: googleai_1.googleAI.model("gemini-2.5-flash"),
});
