import type { Env } from "../../config/env.js";
import type { Message, MessageSource } from "../../generated/prisma/client.js";
import { AppError } from "../../lib/errors.js";
import { decodeCursor, toPage } from "../../lib/pagination.js";
import type { Db } from "../../lib/prisma.js";
import {
  drugToSourceSnapshot,
  formatDrugFallbackAnswer,
  formatDrugSupplementalContext,
  type DrugsService,
} from "../drugs/drugs.service.js";
import {
  generateSmartChatTitle,
  humanizeRagAnswer,
} from "../rag/humanizer.js";
import type { Language, RagAnswer, RagClient } from "../rag/rag.types.js";

/** A pending message older than this is assumed orphaned (e.g. server crash mid-request). */
const STALE_PENDING_MS = 2 * 60 * 1000;
const TITLE_MAX_CHARS = 50;

type MessageWithSources = Message & { sources: MessageSource[] };

export interface PublicSource {
  documentId: string;
  chunkId: string;
  title: string;
  sourceUrl: string | null;
  excerpt: string | null;
  relevanceScore: number | null;
}

export interface PublicMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  language: Language;
  status: "pending" | "completed" | "failed";
  insufficientEvidence: boolean;
  sources: PublicSource[];
  createdAt: string;
}

export function toPublicSource(s: MessageSource): PublicSource {
  return {
    documentId: s.documentId,
    chunkId: s.chunkId,
    title: s.title,
    sourceUrl: s.sourceUrl,
    excerpt: s.excerpt,
    relevanceScore: s.relevanceScore,
  };
}

export function toPublicMessage(m: MessageWithSources): PublicMessage {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    language: m.language,
    status: m.status,
    insufficientEvidence: m.insufficientEvidence,
    sources: [...m.sources]
      .sort((a, b) => a.position - b.position)
      .map(toPublicSource),
    createdAt: m.createdAt.toISOString(),
  };
}

/** Builds a clean ~50-char chat title from the first question (supports OCR labels & word boundaries). */
export function titleFromQuestion(content: string): string {
  const normalized = content.replace(/\r\n/g, "\n").trim();

  // If the first message came from OCR ("اسم الدواء: ...\nالمادة الفعالة: ...\nالتركيز: ..."), make a crisp drug title.
  const drugNameMatch = normalized.match(
    /(?:اسم الدواء|Drug Name)\s*:\s*([^\n]+)/i,
  );
  const ingredientMatch = normalized.match(
    /(?:المادة الفعالة|Active Ingredient)\s*:\s*([^\n]+)/i,
  );
  const strengthMatch = normalized.match(
    /(?:التركيز|Strength)\s*:\s*([^\n]+)/i,
  );
  if (drugNameMatch?.[1] || ingredientMatch?.[1]) {
    const invalid = /^(غير واضح|not visible|n\/a|-)$/i;
    const rawName = drugNameMatch?.[1]?.trim() ?? "";
    const rawIng = ingredientMatch?.[1]?.trim() ?? "";
    const rawStr = strengthMatch?.[1]?.trim() ?? "";
    const primary = !invalid.test(rawName)
      ? rawName
      : !invalid.test(rawIng)
        ? rawIng
        : "";
    const cleanStr = rawStr && !invalid.test(rawStr) ? rawStr : "";
    const ocrTitle = [primary, cleanStr].filter(Boolean).join(" ").trim();
    if (ocrTitle) {
      const chars = Array.from(ocrTitle);
      return chars.length <= TITLE_MAX_CHARS
        ? ocrTitle
        : `${chars.slice(0, TITLE_MAX_CHARS).join("").trimEnd()}…`;
    }
  }

  // Collapse whitespace & cut cleanly on a word boundary so Arabic/emoji never break.
  const singleLine = normalized.replace(/\*/g, "").replace(/\s+/g, " ").trim();
  const chars = Array.from(singleLine);
  if (chars.length <= TITLE_MAX_CHARS) return singleLine;

  const sliced = chars.slice(0, TITLE_MAX_CHARS).join("");
  const lastSpace = sliced.lastIndexOf(" ");
  const cleanCut =
    lastSpace > Math.floor(TITLE_MAX_CHARS * 0.6)
      ? sliced.slice(0, lastSpace)
      : sliced;
  return `${cleanCut.trimEnd()}…`;
}

export interface SendResult {
  userMessage: MessageWithSources;
  assistantMessage: MessageWithSources;
  insufficientEvidence: boolean;
}

export class MessagesService {
  constructor(
    private readonly db: Db,
    private readonly rag: RagClient,
    private readonly contextMaxMessages: number,
    private readonly drugs?: DrugsService,
    private readonly env?: Env,
  ) {}

  async history(
    userId: string,
    chatId: string,
    limit: number,
    rawCursor: string | undefined,
  ) {
    const cursor = decodeCursor(rawCursor);
    await this.assertOwned(userId, chatId);
    const rows = await this.db.message.findMany({
      where: {
        chatId,
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.at } },
                { createdAt: cursor.at, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: { sources: true },
    });
    const page = toPage(rows, limit, (m) => ({ at: m.createdAt, id: m.id }));
    // Pages walk back in time (nextCursor = older messages); items inside a page are oldest-first
    // so the UI can prepend a page as-is.
    return { items: page.items.reverse(), nextCursor: page.nextCursor };
  }

  /**
   * Reference guide, section 8: save the question, call RAG with bounded context,
   * save the answer with its source snapshot. On failure the question is kept as `failed`
   * and no assistant answer is ever invented.
   */
  async send(
    userId: string,
    chatId: string,
    content: string,
    language: Language | undefined,
    requestId?: string,
  ): Promise<SendResult> {
    const { userMessage, isFirstMessage } = await this.db.$transaction(
      async (tx) => {
        // Row lock serializes concurrent sends to the same chat.
        const locked = await tx.$queryRaw<{ title: string | null }[]>`
          SELECT title FROM chats WHERE id = ${chatId}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
        const chat = locked[0];
        if (!chat) throw new AppError("NOT_FOUND", "Chat not found");

        const staleBefore = new Date(Date.now() - STALE_PENDING_MS);
        await tx.message.updateMany({
          where: { chatId, status: "pending", createdAt: { lt: staleBefore } },
          data: { status: "failed" },
        });
        if (await tx.message.count({ where: { chatId, status: "pending" } })) {
          throw new AppError(
            "MESSAGE_IN_PROGRESS",
            "Wait for the previous answer before sending another question",
          );
        }

        const lang =
          language ??
          (
            await tx.user.findUniqueOrThrow({
              where: { id: userId },
              select: { preferredLanguage: true },
            })
          ).preferredLanguage;
        const created = await tx.message.create({
          data: {
            chatId,
            role: "user",
            content,
            language: lang,
            status: "pending",
          },
        });
        await tx.chat.update({
          where: { id: chatId },
          data: {
            updatedAt: new Date(),
            ...(chat.title === null ? { title: titleFromQuestion(content) } : {}),
          },
        });
        return { userMessage: created, isFirstMessage: chat.title === null };
      },
    );

    try {
      const context = await this.buildContext(chatId, userMessage);
      const matchedDrugs = this.drugs
        ? await this.drugs.findMatchingForQuestion(content)
        : [];
      const drugContextEntries = matchedDrugs.map((drug) => ({
        role: "assistant" as const,
        content: formatDrugSupplementalContext(drug),
      }));
      const ragContext = [...context, ...drugContextEntries];

      let answer: RagAnswer;
      try {
        answer = await this.rag.query(
          {
            question: content,
            language: userMessage.language,
            conversationContext: ragContext,
          },
          requestId ? { requestId } : {},
        );
      } catch (ragError) {
        if (
          matchedDrugs.length > 0 &&
          ragError instanceof AppError &&
          (ragError.code === "RAG_UNAVAILABLE" || ragError.code === "RAG_TIMEOUT")
        ) {
          answer = {
            answer: formatDrugFallbackAnswer(matchedDrugs, userMessage.language),
            language: userMessage.language,
            sources: matchedDrugs.map((d) =>
              drugToSourceSnapshot(d, userMessage.language),
            ),
            insufficientEvidence: false,
          };
        } else {
          throw ragError;
        }
      }

      if (matchedDrugs.length > 0) {
        const drugSources = matchedDrugs.map((d) =>
          drugToSourceSnapshot(d, userMessage.language),
        );
        const existingIds = new Set(answer.sources.map((s) => s.documentId));
        const extraSources = drugSources.filter(
          (s) => !existingIds.has(s.documentId),
        );

        if (answer.insufficientEvidence) {
          answer = {
            answer: formatDrugFallbackAnswer(matchedDrugs, userMessage.language),
            language: userMessage.language,
            sources: [...extraSources, ...answer.sources],
            insufficientEvidence: false,
          };
        } else if (extraSources.length > 0) {
          answer = {
            ...answer,
            sources: [...answer.sources, ...extraSources],
          };
        }
      }

      // If neither DailyMed RAG (no sources / insufficientEvidence) nor PostgreSQL catalog has info,
      // give a clear safe message advising a doctor/pharmacist and notify admins.
      const hasNoVerifiedInfo =
        (answer.insufficientEvidence || answer.sources.length === 0) &&
        matchedDrugs.length === 0;
      if (hasNoVerifiedInfo) {
        if (this.drugs) {
          await this.drugs
            .logMissingRequest(content, userMessage.language)
            .catch(() => undefined);
        }
        answer = {
          ...answer,
          insufficientEvidence: true,
          answer:
            userMessage.language === "ar"
              ? "حالياً لا تتوفر لديّ معلومات كافية وموثقة حول هذا الدواء في قاعدة بياناتنا أو في نشرات DailyMed. من الأفضل استشارة طبيب أو صيدلي للحصول على إجابة دقيقة وآمنة لحالتك.\n\nوقد قمنا بإرسال إشعار تلقائي لفريق الإدارة لتغذية قاعدة البيانات بمعلومات هذا الدواء في أقرب وقت حتى نتمكن من الإجابة عنه لاحقاً."
              : "I currently do not have enough verified information about this medication in our database or DailyMed references. For your safety, please consult a doctor or pharmacist for accurate guidance.\n\nWe have automatically notified our admin team to add verified information about this medication so we can answer it in the future.",
        };
      }

      // Polish the grounded answer into natural Gemini-style prose (never inventing medical facts).
      if (this.env && !answer.insufficientEvidence) {
        answer = {
          ...answer,
          answer: await humanizeRagAnswer(
            this.env,
            answer.answer,
            content,
            answer.language,
          ),
        };
      }

      // Refine the first message's auto-title using Gemini (3-5 crisp words).
      const smartTitle =
        this.env && isFirstMessage
          ? await generateSmartChatTitle(
              this.env,
              content,
              answer.answer,
              userMessage.language,
            )
          : null;

      return await this.db.$transaction(async (tx) => {
        const completedUser = await tx.message.update({
          where: { id: userMessage.id },
          data: { status: "completed" },
          include: { sources: true },
        });
        const assistant = await tx.message.create({
          data: {
            chatId,
            role: "assistant",
            content: answer.answer,
            language: answer.language,
            status: "completed",
            insufficientEvidence: answer.insufficientEvidence,
            sources: {
              create: answer.sources.map((s, position) => ({
                position,
                documentId: s.documentId,
                chunkId: s.chunkId,
                title: s.title,
                sourceUrl: s.sourceUrl,
                excerpt: s.excerpt,
                relevanceScore: s.relevanceScore,
              })),
            },
          },
          include: { sources: true },
        });
        await tx.chat.update({
          where: { id: chatId },
          data: {
            updatedAt: new Date(),
            ...(smartTitle ? { title: smartTitle } : {}),
          },
        });
        return {
          userMessage: completedUser,
          assistantMessage: assistant,
          insufficientEvidence: answer.insufficientEvidence,
        };
      });
    } catch (error) {
      await this.db.message
        .update({ where: { id: userMessage.id }, data: { status: "failed" } })
        .catch(() => undefined);
      if (error instanceof AppError) {
        throw new AppError(error.code, error.message, {
          userMessageId: userMessage.id,
        });
      }
      throw error;
    }
  }

  /** Last N completed messages before the new question, oldest first. Failed questions are left out. */
  private async buildContext(chatId: string, current: Message) {
    if (this.contextMaxMessages === 0) return [];
    const rows = await this.db.message.findMany({
      where: {
        chatId,
        status: "completed",
        id: { not: current.id },
        createdAt: { lte: current.createdAt },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: this.contextMaxMessages,
      select: { role: true, content: true },
    });
    return rows.reverse();
  }

  private async assertOwned(userId: string, chatId: string) {
    const chat = await this.db.chat.findFirst({
      where: { id: chatId, userId },
      select: { id: true },
    });
    if (!chat) throw new AppError("NOT_FOUND", "Chat not found");
  }
}
