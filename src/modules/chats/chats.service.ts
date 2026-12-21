import type { Chat } from "../../generated/prisma/client.js";
import { AppError } from "../../lib/errors.js";
import { decodeCursor, toPage } from "../../lib/pagination.js";
import type { Db } from "../../lib/prisma.js";

export interface PublicChat {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toPublicChat(chat: Chat): PublicChat {
  return {
    id: chat.id,
    title: chat.title,
    createdAt: chat.createdAt.toISOString(),
    updatedAt: chat.updatedAt.toISOString(),
  };
}

const notFound = () => new AppError("NOT_FOUND", "Chat not found");

/** Every query is scoped by userId: another user's chat is indistinguishable from a missing one. */
export class ChatsService {
  constructor(private readonly db: Db) {}

  create(userId: string, title: string | undefined) {
    return this.db.chat.create({ data: { userId, title: title ?? null } });
  }

  async list(userId: string, limit: number, rawCursor: string | undefined) {
    const cursor = decodeCursor(rawCursor);
    const rows = await this.db.chat.findMany({
      where: {
        userId,
        ...(cursor
          ? {
              OR: [
                { updatedAt: { lt: cursor.at } },
                { updatedAt: cursor.at, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });
    return toPage(rows, limit, (c) => ({ at: c.updatedAt, id: c.id }));
  }

  async getOwned(userId: string, chatId: string) {
    const chat = await this.db.chat.findFirst({
      where: { id: chatId, userId },
    });
    if (!chat) throw notFound();
    return chat;
  }

  async rename(userId: string, chatId: string, title: string) {
    const { count } = await this.db.chat.updateMany({
      where: { id: chatId, userId },
      data: { title },
    });
    if (count === 0) throw notFound();
    return this.getOwned(userId, chatId);
  }

  async remove(userId: string, chatId: string) {
    // Hard delete; messages and sources go with it (ON DELETE CASCADE).
    const { count } = await this.db.chat.deleteMany({
      where: { id: chatId, userId },
    });
    if (count === 0) throw notFound();
  }
}
