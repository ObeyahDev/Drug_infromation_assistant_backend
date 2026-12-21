import { z } from "zod";

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email());

export const languageSchema = z.enum(["ar", "en"]);

export const registerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: emailSchema,
  password: z.string().min(8).max(128),
  preferredLanguage: languageSchema.optional(),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});

export const googleLoginSchema = z.object({
  idToken: z.string().min(1).max(4096),
});

export const updateMeSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    preferredLanguage: languageSchema.optional(),
  })
  .refine((v) => v.name !== undefined || v.preferredLanguage !== undefined, {
    message: "Provide name or preferredLanguage",
  });
