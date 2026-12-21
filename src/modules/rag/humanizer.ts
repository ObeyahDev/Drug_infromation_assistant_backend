import type { Env } from "../../config/env.js";
import type { Language } from "./rag.types.js";

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
}

export function stripFormatting(raw: string): string {
  return raw
    .replace(/\s*\[S\d+\]/gi, "")
    .replace(/\*/g, "")
    .replace(/^[ \t]*(?:[•*▪▸►\-–—]+|\d+[.)])\s+/gm, "")
    .replace(/^[ \t]*\([أ-يa-zA-Z]\)\s*/gm, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function rewriteWithModel(
  apiKey: string,
  model: string,
  rawAnswer: string,
  question: string,
  language: Language,
): Promise<string | null> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const systemPrompt =
    language === "ar"
      ? `أنت مساعد دوائي لطيف وواضح تتحدث بالعربية الطبيعية السلسة مثل Gemini.
أعد صياغة النص الطبي المرجعي التالي للإجابة على سؤال المستخدم بشكل بشري، مباشر، دافئ، ومنظم في فقرات طبيعية قصيرة.
قواعد صارمة:
1. التزم فقط بالمعلومات الموجودة في النص المرجعي ولا تضف أي جرعة أو معلومة طبية أو تحذير من عندك.
2. لا تستخدم نقاط أو قوائم أو ترقيم أو نجوم (*) أو علامات [S1] أو (أ)/(ب).
3. حافظ على تنبيه الاستشارة الطبية بشكل مختصر ولطيف في فقرة أخيرة قصيرة.`
      : `You are a friendly, clear medication information assistant writing in natural conversational English like Gemini.
Rewrite the reference drug text below to answer the user's question warmly, clearly, and concisely in short natural paragraphs.
Strict rules:
1. Use ONLY facts present in the reference text; never invent dosages, side effects, or medical claims.
2. Do NOT use bullet points, numbered lists, asterisks (*), inline tags like [S1], or markdown.
3. Keep the brief medical-advice disclaimer as a short final paragraph.`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(12_000),
    body: JSON.stringify({
      contents: [
        {
          parts: [
            {
              text: `${systemPrompt}\n\nQuestion: ${question}\n\nReference text:\n${rawAnswer}`,
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.35,
        maxOutputTokens: 700,
      },
    }),
  });

  if (!res.ok) return null;
  const json = (await res.json()) as GeminiResponse;
  const text = json.candidates?.[0]?.content?.parts
    ?.map((p) => p.text ?? "")
    .join("")
    .trim();
  return text ? stripFormatting(text) : null;
}

/**
 * Polishes a grounded RAG answer into smooth Gemini-style conversational prose.
 * Falls back cleanly to the stripped RAG text if Gemini is unconfigured or unavailable.
 */
export async function humanizeRagAnswer(
  env: Env,
  rawAnswer: string,
  question: string,
  language: Language,
): Promise<string> {
  const cleanedFallback = stripFormatting(rawAnswer);
  if (!env.GEMINI_API_KEY || !cleanedFallback) return cleanedFallback;

  const models = [env.GEMINI_MODEL];
  if (
    env.GEMINI_FALLBACK_MODEL &&
    env.GEMINI_FALLBACK_MODEL !== env.GEMINI_MODEL
  ) {
    models.push(env.GEMINI_FALLBACK_MODEL);
  }

  for (const model of models) {
    try {
      const rewritten = await rewriteWithModel(
        env.GEMINI_API_KEY,
        model,
        cleanedFallback,
        question,
        language,
      );
      if (rewritten && rewritten.length > 15) return rewritten;
    } catch {
      // Try fallback model or return cleaned original RAG text.
    }
  }
  return cleanedFallback;
}

/**
 * Generates a short, natural ChatGPT/Gemini-style title (3-6 words) for a new chat.
 * Returns null if Gemini is unconfigured or fails so callers keep the fallback title.
 */
export async function generateSmartChatTitle(
  env: Env,
  question: string,
  answer: string,
  language: Language,
): Promise<string | null> {
  if (!env.GEMINI_API_KEY) return null;

  const prompt =
    language === "ar"
      ? `اكتب عنواناً قصيراً جداً ومختصراً (من 2 إلى 5 كلمات فقط) لهذه المحادثة الدوائية.
القواعد: بدون علامات تنصيص، بدون نجوم (*)، بدون نقطة في النهاية، وبدون أي مقدمات. اذكر اسم الدواء والموضوع الأساسي إن وجد.

السؤال: ${question.slice(0, 300)}
بداية الإجابة: ${answer.slice(0, 300)}`
      : `Write a very short, crisp title (2 to 5 words only) for this medication chat.
Rules: No quotes, no asterisks (*), no trailing period, no preamble. Focus on the drug name and core topic if present.

Question: ${question.slice(0, 300)}
Answer snippet: ${answer.slice(0, 300)}`;

  const models = [env.GEMINI_MODEL];
  if (
    env.GEMINI_FALLBACK_MODEL &&
    env.GEMINI_FALLBACK_MODEL !== env.GEMINI_MODEL
  ) {
    models.push(env.GEMINI_FALLBACK_MODEL);
  }

  for (const model of models) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(6_000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 40,
          },
        }),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as GeminiResponse;
      const raw = json.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("")
        .trim();
      if (!raw) continue;
      const title = raw
        .replace(/[\r\n]+/g, " ")
        .replace(/[*`"'“”‘’]/g, "")
        .replace(/[.،,:：]+$/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (title.length >= 2 && title.length <= 80) return title;
    } catch {
      // ignore and try fallback model
    }
  }
  return null;
}
