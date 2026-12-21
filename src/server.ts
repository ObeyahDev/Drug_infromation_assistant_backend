import { existsSync } from "node:fs";
import { createApp } from "./app.js";
import { EnvValidationError, parseEnv } from "./config/env.js";
import { createPrisma } from "./lib/prisma.js";

// Load .env for local development only; real environments inject variables directly.
if (existsSync(".env")) process.loadEnvFile(".env");

let env;
try {
  env = parseEnv();
} catch (error) {
  if (error instanceof EnvValidationError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}

const { PORT, NODE_ENV } = env;
const db = createPrisma(env.DATABASE_URL);

// Express 5 passes listen errors (e.g. EADDRINUSE) to this callback.
const server = createApp({ env, db }).listen(PORT, (error?: Error) => {
  if (error) {
    console.error(`Failed to start on port ${PORT}: ${error.message}`);
    process.exit(1);
  }
  console.log(`API listening on http://localhost:${PORT}/api/v1 (${NODE_ENV})`);
});

function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    db.$disconnect().finally(() => process.exit(0));
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
