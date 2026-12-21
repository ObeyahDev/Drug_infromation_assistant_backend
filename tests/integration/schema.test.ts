import { describe, expect, it } from 'vitest';
import { useTestDb } from '../helpers/db.js';

describe('database schema (applied migrations)', () => {
  const db = useTestDb();

  it('stores Arabic text unchanged', async () => {
    const user = await db.user.create({ data: { name: 'أحمد', email: 'a@example.com' } });
    const chat = await db.chat.create({ data: { userId: user.id, title: 'الباراسيتامول' } });
    const msg = await db.message.create({
      data: { chatId: chat.id, role: 'user', content: 'ما هي الآثار الجانبية للباراسيتامول؟', language: 'ar', status: 'completed' },
    });
    expect((await db.message.findUniqueOrThrow({ where: { id: msg.id } })).content).toBe('ما هي الآثار الجانبية للباراسيتامول؟');
    expect(user.preferredLanguage).toBe('ar');
    expect(user.passwordHash).toBeNull();
  });

  it('enforces unique email and unique (provider, provider_user_id)', async () => {
    const user = await db.user.create({ data: { name: 'A', email: 'dup@example.com' } });
    await expect(db.user.create({ data: { name: 'B', email: 'dup@example.com' } })).rejects.toThrow();
    await db.authIdentity.create({ data: { userId: user.id, provider: 'google', providerUserId: 'sub-1' } });
    await expect(db.authIdentity.create({ data: { userId: user.id, provider: 'google', providerUserId: 'sub-1' } })).rejects.toThrow();
  });

  it('deleting a user cascades to chats, messages and sources', async () => {
    const user = await db.user.create({ data: { name: 'A', email: 'c@example.com' } });
    const chat = await db.chat.create({ data: { userId: user.id, title: 't' } });
    const msg = await db.message.create({ data: { chatId: chat.id, role: 'assistant', content: 'x', language: 'en', status: 'completed' } });
    await db.messageSource.create({ data: { messageId: msg.id, position: 0, documentId: 'doc-1', chunkId: 'chunk-1', title: 'T' } });

    await db.user.delete({ where: { id: user.id } });

    expect(await db.chat.count()).toBe(0);
    expect(await db.message.count()).toBe(0);
    expect(await db.messageSource.count()).toBe(0);
  });
});
