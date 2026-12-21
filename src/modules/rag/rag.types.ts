// Backend-side view of the RAG service. Everything RAG-specific (HTTP, snake_case,
// error mapping) stays behind this interface so contract changes touch one adapter.

export type Language = "ar" | "en";

export interface RagContextMessage {
  role: "user" | "assistant";
  content: string;
}

export interface RagQuery {
  question: string;
  language: Language;
  /** Oldest first, already bounded by RAG_CONTEXT_MAX_MESSAGES. */
  conversationContext: RagContextMessage[];
}

export interface RagSource {
  documentId: string;
  chunkId: string;
  title: string;
  sourceUrl: string | null;
  excerpt: string | null;
  relevanceScore: number | null;
}

export interface RagAnswer {
  answer: string;
  language: Language;
  sources: RagSource[];
  insufficientEvidence: boolean;
}

export interface RagRequestOptions {
  /** Correlation id forwarded to RAG for log tracing. */
  requestId?: string;
}

export interface RagClient {
  /** Resolves with an answer, or rejects with AppError RAG_UNAVAILABLE / RAG_TIMEOUT. */
  query(query: RagQuery, options?: RagRequestOptions): Promise<RagAnswer>;
}
