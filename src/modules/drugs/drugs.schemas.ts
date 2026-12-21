import { z } from "zod";

const trimmedString = (max: number) => z.string().trim().min(1).max(max);

const stringListSchema = z
  .array(z.string().trim().min(1).max(500))
  .max(100)
  .transform((items) => Array.from(new Set(items)));

export const drugDosageSchema = z.object({
  ageGroup: trimmedString(120),
  dosageForm: trimmedString(120),
  strength: trimmedString(120),
  routeAndDirections: trimmedString(1000),
});

export type DrugDosage = z.infer<typeof drugDosageSchema>;

export const createDrugSchema = z.object({
  nameEn: trimmedString(200),
  nameAr: trimmedString(200),
  activeIngredient: trimmedString(300),
  indications: stringListSchema.default([]),
  dosages: z.array(drugDosageSchema).max(30).default([]),
  sideEffects: stringListSchema.default([]),
  interactions: stringListSchema.default([]),
  warnings: stringListSchema.default([]),
  sourceName: z.string().trim().min(1).max(255).optional().nullable(),
  sourceUrl: z.url({ protocol: /^https?$/ }).max(2048),
});

export const updateDrugSchema = createDrugSchema
  .partial()
  .refine((val) => Object.keys(val).length > 0, {
    message: "Provide at least one field to update",
  });

export const listDrugsQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type CreateDrugInput = z.infer<typeof createDrugSchema>;
export type UpdateDrugInput = z.infer<typeof updateDrugSchema>;
