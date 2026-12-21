import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['tests/setup/global-db.ts'],
    // Test files share one database and truncate it, so run them one at a time.
    fileParallelism: false,
    hookTimeout: 60_000,
    testTimeout: 15_000,
  },
});
