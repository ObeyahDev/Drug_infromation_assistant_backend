import { Router } from "express";
import { z } from "zod";
import { pageQuerySchema, parseId } from "../../lib/pagination.js";
import { currentUserId } from "../../middlewares/auth.js";
import { toPublicChat, type ChatsService } from "./chats.service.js";

const titleSchema = z.string().trim().min(1).max(200);
const createChatSchema = z.object({ title: titleSchema.optional() });
const renameChatSchema = z.object({ title: titleSchema });

/** Mount behind requireAuth. */
export function chatsRouter(deps: { chats: ChatsService; messages: Router }) {
  const { chats } = deps;
  const router = Router();

  router.use("/:chatId/messages", deps.messages);

  router.post("/", async (req, res) => {
    const { title } = createChatSchema.parse(req.body ?? {});
    const chat = await chats.create(currentUserId(req), title);
    res.status(201).json({ success: true, data: { chat: toPublicChat(chat) } });
  });

  router.get("/", async (req, res) => {
    const { limit, cursor } = pageQuerySchema.parse(req.query);
    const page = await chats.list(currentUserId(req), limit, cursor);
    res.json({
      success: true,
      data: {
        items: page.items.map(toPublicChat),
        nextCursor: page.nextCursor,
      },
    });
  });

  router.get("/:chatId", async (req, res) => {
    const chat = await chats.getOwned(
      currentUserId(req),
      parseId(req.params.chatId, "Chat"),
    );
    res.json({ success: true, data: { chat: toPublicChat(chat) } });
  });

  router.patch("/:chatId", async (req, res) => {
    const chatId = parseId(req.params.chatId, "Chat");
    const { title } = renameChatSchema.parse(req.body);
    const chat = await chats.rename(currentUserId(req), chatId, title);
    res.json({ success: true, data: { chat: toPublicChat(chat) } });
  });

  router.delete("/:chatId", async (req, res) => {
    await chats.remove(currentUserId(req), parseId(req.params.chatId, "Chat"));
    res.json({ success: true, data: null });
  });

  return router;
}
