import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { Env } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";

const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;

const ocrRequestSchema = z.object({
  // Base64 payload without data URI prefix (~4MB binary max ~5.5MB base64)
  imageBase64: z
    .string()
    .trim()
    .min(16)
    .max(6 * 1024 * 1024),
  mimeType: z.enum(ALLOWED_MIME_TYPES),
  language: z.enum(["ar", "en"]).optional(),
});

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
}

function cleanOcrText(raw: string): string {
  // Remove ONLY asterisk characters while keeping all text inside intact.
  return raw
    .replace(/\*/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function callGeminiOcr(
  apiKey: string,
  model: string,
  imageBase64: string,
  mimeType: string,
  language: "ar" | "en",
): Promise<string> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt =
    language === "ar"
      ? `استخرج من صورة الدواء ثلاثة أشياء فقط: اسم الدواء، المادة الفعالة، والتركيز.
أعد النتيجة بهذا التنسيق فقط وبدون أي مقدمات أو نجوم (*) أو نصائح طبية:
اسم الدواء: <اكتب اسم الدواء هنا أو غير واضح>
المادة الفعالة: <اكتب المادة الفعالة هنا أو غير واضح>
التركيز: <اكتب التركيز هنا أو غير واضح>`
      : `Extract ONLY three things from this medication image: the drug name, the active ingredient, and the strength.
Return ONLY this exact format with NO preamble, NO asterisks (*), and NO medical advice:
Drug Name: <drug name or Not visible>
Active Ingredient: <active ingredient or Not visible>
Strength: <strength or Not visible>`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(25_000),
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inline_data: {
                mime_type: mimeType,
                data: imageBase64,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 1024,
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`Gemini HTTP ${response.status}`);
  }

  const json = (await response.json()) as GeminiResponse;
  const text = json.candidates?.[0]?.content?.parts
    ?.map((p) => p.text ?? "")
    .join("")
    .trim();

  if (!text) {
    throw new Error("Gemini returned empty text");
  }
  return cleanOcrText(text);
}

/**
 * Mounted at /api/v1/ocr behind requireAuth + rateLimit.
 * Extracts plain text from a medication image using Gemini Vision.
 * Images are processed transiently in memory — never persisted and never sent to RAG.
 */
export function ocrRouter(deps: { env: Env; rateLimit: RequestHandler }) {
  const { env, rateLimit } = deps;
  const router = Router();

  router.post("/", rateLimit, async (req, res) => {
    if (!env.GEMINI_API_KEY) {
      throw new AppError(
        "OCR_DISABLED",
        "OCR service is not configured on the server",
      );
    }

    const input = ocrRequestSchema.parse(req.body);
    const cleanedBase64 = input.imageBase64.replace(
      /^data:image\/[a-zA-Z0-9.+-]+;base64,/,
      "",
    );
    const lang = input.language ?? "ar";

    const modelsToTry = [env.GEMINI_MODEL];
    if (
      env.GEMINI_FALLBACK_MODEL &&
      env.GEMINI_FALLBACK_MODEL !== env.GEMINI_MODEL
    ) {
      modelsToTry.push(env.GEMINI_FALLBACK_MODEL);
    }

    let lastError: unknown;
    for (const model of modelsToTry) {
      try {
        const text = await callGeminiOcr(
          env.GEMINI_API_KEY,
          model,
          cleanedBase64,
          input.mimeType,
          lang,
        );
        res.json({
          success: true,
          data: { text, model },
        });
        return;
      } catch (err) {
        lastError = err;
        console.error("Gemini OCR attempt failed", {
          model,
          requestId: res.locals.requestId,
          error: (err as Error).message,
        });
      }
    }

    throw new AppError(
      "OCR_FAILED",
      "Could not extract text from the image. Please try a clearer photo.",
      { reason: (lastError as Error | undefined)?.message ?? "unknown" },
    );
  });

  return router;
}
