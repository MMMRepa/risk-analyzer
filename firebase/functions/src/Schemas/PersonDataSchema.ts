import { z } from "genkit";

// Схема для анализа данных о человеке

const PersonInfoSchema = z.object({
  fullName: z.string().optional(),
  position: z.string().optional(),
  company: z.string().optional(),
  checkType: z.string().optional(),
  checkDate: z.string().optional(),
  birthYear: z.number().optional(),
  researchDateTime: z.string().optional(),
});
const ShortenedPersonInfoSchema = z.object({
  fullName: z.string().optional(),
  company: z.string().optional(),
  checkType: z.string().optional(),
  checkDate: z.string().optional(),
});

export { PersonInfoSchema, ShortenedPersonInfoSchema };
