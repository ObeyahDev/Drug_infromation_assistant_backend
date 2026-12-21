import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";

const execFileAsync = promisify(execFile);

const ttsSchema = z.object({
  text: z.string().trim().min(1).max(3000),
  language: z.enum(["ar", "en"]).optional(),
});

function cleanForSpeech(raw: string): string {
  return raw
    .replace(/\s*\[S\d+\]/gi, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[⚠️•▪▸►*#`]/g, " ")
    .replace(/\(([أ-يa-zA-Z])\)/g, " ")
    .replace(/\n+/g, ". ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\.\s*\./g, ".")
    .trim();
}

async function synthesizeMacSay(
  text: string,
  voiceCandidates: string[],
  rateWpm: number,
): Promise<Buffer> {
  const tmpFile = join(tmpdir(), `dawaa-tts-${randomUUID()}.m4a`);
  try {
    let lastError: unknown;
    for (const voice of voiceCandidates) {
      try {
        await execFileAsync(
          "say",
          [
            "-v",
            voice,
            "-r",
            String(rateWpm),
            "-o",
            tmpFile,
            "--file-format=m4af",
            text,
          ],
          { timeout: 25_000 },
        );
        return await readFile(tmpFile);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError ?? new Error("No matching macOS voice available");
  } finally {
    await unlink(tmpFile).catch(() => undefined);
  }
}

/**
 * Mounted at /api/v1/tts behind requireAuth + rateLimit.
 * Uses local macOS male voices (Majed for Arabic, Daniel/Aaron for English at calm pace).
 */
export function ttsRouter(deps: { rateLimit: RequestHandler }) {
  const router = Router();

  router.post("/", deps.rateLimit, async (req, res) => {
    const input = ttsSchema.parse(req.body);
    const spoken = cleanForSpeech(input.text);
    if (!spoken) {
      throw new AppError("VALIDATION_ERROR", "No speakable text provided");
    }

    const hasArabic = /[\u0600-\u06FF]/.test(spoken);
    const lang = hasArabic ? "ar" : (input.language ?? "en");

    // Male voices at natural, calm reading speed.
    const voices = lang === "ar" ? ["Majed"] : ["Daniel", "Aaron", "Fred"];
    const rateWpm = lang === "ar" ? 158 : 155;

    try {
      const audio = await synthesizeMacSay(spoken, voices, rateWpm);
      res.setHeader("Content-Type", "audio/mp4");
      res.setHeader("Cache-Control", "no-store");
      res.status(200).send(audio);
    } catch (err) {
      console.error("TTS synthesis failed", {
        lang,
        error: (err as Error).message,
      });
      throw new AppError(
        "INTERNAL_ERROR",
        "Text-to-speech synthesis is unavailable on this server",
      );
    }
  });

  return router;
}
