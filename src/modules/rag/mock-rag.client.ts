import { AppError } from "../../lib/errors.js";
import type { RagAnswer, RagClient, RagQuery } from "./rag.types.js";

/**
 * Development stand-in for the Python RAG service (RAG_MODE=mock).
 * Answers are clearly labelled as fake and are NOT medical information.
 *
 * Magic words let the frontend exercise every UI state:
 *   #insufficient -> insufficientEvidence: true, no sources
 *   #fail         -> RAG_UNAVAILABLE (502)
 *   #timeout      -> RAG_TIMEOUT (504)
 */
export class MockRagClient implements RagClient {
  constructor(private readonly delayMs = 0) {}

  async query(query: RagQuery): Promise<RagAnswer> {
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));

    const q = query.question.toLowerCase();
    if (q.includes("#fail"))
      throw new AppError(
        "RAG_UNAVAILABLE",
        "Answer service is unavailable, please retry",
      );
    if (q.includes("#timeout"))
      throw new AppError(
        "RAG_TIMEOUT",
        "Answer service took too long, please retry",
      );

    const ar = query.language === "ar";
    if (q.includes("#insufficient")) {
      return {
        answer: ar
          ? "[رد تجريبي] لا توجد أدلة كافية في المصادر للإجابة على هذا السؤال."
          : "[MOCK] There is not enough evidence in the sources to answer this question.",
        language: query.language,
        sources: [],
        insufficientEvidence: true,
      };
    }

    return {
      answer: ar
        ? `[رد تجريبي - ليس معلومة طبية] هذا رد وهمي من خدمة RAG التجريبية على سؤالك. عدد الرسائل السابقة في السياق: ${query.conversationContext.length}.`
        : `[MOCK - not medical information] This is a placeholder answer from the mock RAG service. Previous messages in context: ${query.conversationContext.length}.`,
      language: query.language,
      sources: [
        {
          documentId: "mock-doc-1",
          chunkId: "mock-chunk-1",
          title: ar ? "مرجع تجريبي" : "Mock Reference",
          sourceUrl: "https://example.invalid/mock-reference",
          excerpt: ar
            ? "مقتطف تجريبي من المصدر."
            : "Mock excerpt from the source.",
          relevanceScore: 0.9,
        },
      ],
      insufficientEvidence: false,
    };
  }
}
