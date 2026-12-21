import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { pageQuerySchema, parseId } from "../../lib/pagination.js";
import { currentUserId } from "../../middlewares/auth.js";
import {
  toPublicMessage,
  toPublicSource,
  type MessagesService,
} from "./messages.service.js";

/** Mounted at /chats/:chatId/messages (behind requireAuth). */
export function messagesRouter(deps: {
  messages: MessagesService;
  maxChars: number;
  rateLimit: RequestHandler;
}) {
  const { messages, maxChars, rateLimit } = deps;
  const router = Router({ mergeParams: true });

  const sendSchema = z.object({
    content: z.string().trim().min(1).max(maxChars),
    language: z.enum(["ar", "en"]).optional(),
  });

  router.get("/", async (req, res) => {
    const chatId = parseId(
      (req.params as Record<string, string>).chatId,
      "Chat",
    );
    const { limit, cursor } = pageQuerySchema.parse(req.query);
    const page = await messages.history(
      currentUserId(req),
      chatId,
      limit,
      cursor,
    );
    res.json({
      success: true,
      data: {
        items: page.items.map(toPublicMessage),
        nextCursor: page.nextCursor,
      },
    });
  });

  router.post("/", rateLimit, async (req, res) => {
    const chatId = parseId(
      (req.params as Record<string, string>).chatId,
      "Chat",
    );
    const { content, language } = sendSchema.parse(req.body);
    const result = await messages.send(
      currentUserId(req),
      chatId,
      content,
      language,
      res.locals.requestId as string | undefined,
    );
    const assistant = toPublicMessage(result.assistantMessage);
    res.status(201).json({
      success: true,
      data: {
        userMessage: toPublicMessage(result.userMessage),
        assistantMessage: assistant,
        sources: result.assistantMessage.sources
          .sort((a, b) => a.position - b.position)
          .map(toPublicSource),
        insufficientEvidence: result.insufficientEvidence,
      },
    });
  });

  return router;
}
