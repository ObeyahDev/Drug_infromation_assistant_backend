import { afterAll, beforeEach, inject } from "vitest";
import { createPrisma, type Db } from "../../src/lib/prisma.js";

/** Shared Prisma client for one test file; tables are emptied before each test. */
export function useTestDb(): Db {
  const db = createPrisma(inject("databaseUrl"));

  beforeEach(async () => {
    await db.$executeRawUnsafe(
      "TRUNCATE message_sources, messages, chats, refresh_tokens, auth_identities, users RESTART IDENTITY CASCADE",
    );
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  return db;
}

export function testDatabaseUrl(): string {
  return inject("databaseUrl");
}
