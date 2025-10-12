import * as logger from "firebase-functions/logger";

interface EmailPayload {
  to: string;
  subject: string;
  html: string;
}

// Placeholder email sender. Replace with SendGrid/Nodemailer implementation.
export async function sendEmail(payload: EmailPayload) {
  logger.info("📨 sendEmail placeholder", {
    to: payload.to,
    subject: payload.subject,
  });
  // Implement provider here (SendGrid, Mailgun, Nodemailer with SMTP, etc.)
  // For now, just log and return success
  return { success: true };
}
