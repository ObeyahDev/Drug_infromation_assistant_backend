// Adapter for the Python RAG service over internal HTTP + JSON.
//
// ⚠️ Implements the PROPOSED contract (reference guide, section 7), not yet confirmed by
// the RAG team. When they confirm or change it, this file is the only place to update.
// Pending: auth scheme, schema version, retries/idempotency, streaming.
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import type {
  RagAnswer,
  RagClient,
  RagQuery,
  RagRequestOptions,
} from "./rag.types.js";

const ragSourceSchema = z.object({
  document_id: z.string().min(1).max(255),
  chunk_id: z.string().min(1).max(255),
  title: z.string().min(1).max(500),
  source_url: z.string().nullish(),
  excerpt: z.string().nullish(),
  relevance_score: z.number().finite().nullish(),
});

const ragResponseSchema = z.object({
  answer: z.string(),
  language: z.enum(["ar", "en"]),
  sources: z.array(ragSourceSchema).max(50),
  insufficient_evidence: z.boolean(),
});

/** Only http(s) links ever reach the frontend; anything else (javascript:, data:, junk) becomes null. */
export function safeSourceUrl(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

export interface HttpRagOptions {
  baseUrl: string;
  timeoutMs: number;
  apiKey?: string | undefined;
  fetchImpl?: typeof fetch;
  log?: (message: string, meta: Record<string, unknown>) => void;
}

export class HttpRagClient implements RagClient {
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;
  private readonly log: NonNullable<HttpRagOptions["log"]>;

  constructor(private readonly options: HttpRagOptions) {
    this.endpoint = new URL("/api/v1/rag/query", options.baseUrl).toString();
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.log = options.log ?? ((message, meta) => console.error(message, meta));
  }

  async query(
    query: RagQuery,
    opts: RagRequestOptions = {},
  ): Promise<RagAnswer> {
    const unavailable = () =>
      new AppError(
        "RAG_UNAVAILABLE",
        "Answer service is unavailable, please retry",
      );
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (opts.requestId) headers["X-Request-Id"] = opts.requestId;
    if (this.options.apiKey)
      headers.Authorization = `Bearer ${this.options.apiKey}`;

    // Never send user identity (name/email) to RAG: only question, language, context.
    const body = JSON.stringify({
      question: query.question,
      language: query.language,
      conversation_context: query.conversationContext.map((m) => ({
        role: m.role,
        content: m.content,
      })),
    });

    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
    } catch (error) {
      if (
        error instanceof DOMException &&
        (error.name === "TimeoutError" || error.name === "AbortError")
      ) {
        this.log("RAG request timed out", {
          requestId: opts.requestId,
          timeoutMs: this.options.timeoutMs,
        });
        throw new AppError(
          "RAG_TIMEOUT",
          "Answer service took too long, please retry",
        );
      }
      this.log("RAG request failed", {
        requestId: opts.requestId,
        error: (error as Error).message,
      });
      throw unavailable();
    }

    if (!response.ok) {
      this.log("RAG returned an error status", {
        requestId: opts.requestId,
        status: response.status,
      });
      throw unavailable();
    }

    let parsed;
    try {
      parsed = ragResponseSchema.safeParse(await response.json());
    } catch {
      parsed = undefined;
    }
    if (!parsed?.success) {
      this.log("RAG returned a malformed payload", {
        requestId: opts.requestId,
        issues: parsed?.error.issues.map(
          (i) => `${i.path.join(".")}: ${i.message}`,
        ) ?? ["invalid JSON"],
      });
      throw unavailable();
    }

    const data = parsed.data;
    return {
      answer: data.answer,
      language: data.language,
      insufficientEvidence: data.insufficient_evidence,
      sources: data.sources.map((s) => ({
        documentId: s.document_id,
        chunkId: s.chunk_id,
        title: s.title,
        sourceUrl: safeSourceUrl(s.source_url),
        excerpt: s.excerpt ?? null,
        relevanceScore: s.relevance_score ?? null,
      })),
    };
  }
}
