import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not load .env by itself. An already-set DATABASE_URL always wins,
// so tests (which inject a throwaway database) can never touch the real one.
if (!process.env.DATABASE_URL && existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Only migrate/db commands need a real URL; `prisma generate` works without one.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
