import { z } from "zod";

export const FinalSchema = z.object({
  personInfo: z.object({
    researchDateTime: z.string().optional(),
    company: z.string().optional(),
    birthDate: z.string().optional(),
    checkType: z.string().default("Плановая проверка"),
    fullName: z.string().optional(),
    checkDate: z.string().optional(),
  }),
  groupsrating: z.object({
    finance: z.number().min(1).max(4),
    information: z.number().min(1).max(4),
    factor: z.number().min(1).max(4),
    inventory: z.number().min(1).max(4),
  }),
  reasoning: z.string().min(1),
  conclusion: z.string().min(1),
});

export type FinalOut = z.infer<typeof FinalSchema>;
