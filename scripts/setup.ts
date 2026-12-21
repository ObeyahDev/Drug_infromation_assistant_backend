// One-command setup: `npm run setup`
//   1. creates .env from .env.example (with a random JWT_SECRET) if it does not exist
//   2. validates the configuration
//   3. checks the database connection and that it is UTF8 (needed for Arabic)
//   4. applies all migrations
// Safe to run again at any time.
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { EnvValidationError, parseEnv } from "../src/config/env.js";

function ok(msg: string) {
  console.log(`  ✔ ${msg}`);
}

// A function declaration (not an arrow) so TypeScript narrows after calls to it.
function fail(msg: string, hint?: string): never {
  console.error(`  ✖ ${msg}`);
  if (hint) console.error(`    → ${hint}`);
  process.exit(1);
}

console.log("\nDrug Information Assistant — backend setup\n");

// 1. .env
if (!existsSync(".env")) {
  const secret = randomBytes(48).toString("base64url");
  const content = readFileSync(".env.example", "utf8").replace(
    /^JWT_SECRET=.*$/m,
    `JWT_SECRET=${secret}`,
  );
  writeFileSync(".env", content);
  ok("Created .env with a random JWT_SECRET");
  console.log(
    "\n  Now open .env, set DATABASE_URL to your PostgreSQL, then run `npm run setup` again.",
  );
  console.log(
    "  (For local development over http://localhost you may also set COOKIE_SECURE=false.)\n",
  );
  process.exit(0);
}
// loadEnvFile never overrides variables already set in the environment (same as the app).
process.loadEnvFile(".env");
ok(".env found");

// 2. config
let env;
try {
  env = parseEnv();
} catch (error) {
  if (error instanceof EnvValidationError)
    fail(error.message, "Fix these values in .env");
  throw error;
}
if (env.DATABASE_URL.includes("CHANGE_ME"))
  fail(
    "DATABASE_URL still has the placeholder password",
    "Edit DATABASE_URL in .env",
  );
if (env.JWT_SECRET.startsWith("CHANGE_ME"))
  fail(
    "JWT_SECRET is still the placeholder",
    "Delete the JWT_SECRET line value and put a long random string",
  );
ok(
  `Configuration valid (RAG_MODE=${env.RAG_MODE}, Google sign-in ${env.GOOGLE_CLIENT_ID ? "enabled" : "disabled"})`,
);

// 3. database
const client = new pg.Client({
  connectionString: env.DATABASE_URL,
  connectionTimeoutMillis: 8000,
});
try {
  await client.connect();
} catch (error) {
  const e = error as NodeJS.ErrnoException & { code?: string };
  const hints: Record<string, string> = {
    ECONNREFUSED:
      "PostgreSQL is not running on that host/port, or not listening for remote connections (listen_addresses).",
    ETIMEDOUT:
      "Host unreachable: check the IP, Tailscale/VPN, and the firewall on the database machine.",
    ENOTFOUND: "Unknown host name in DATABASE_URL.",
    "28P01": "Wrong user or password in DATABASE_URL.",
    "3D000":
      "The database does not exist yet: run docs/database-setup.sql on the database server.",
    "28000":
      "The server rejected this client: add your IP to pg_hba.conf on the database server.",
  };
  fail(
    `Cannot connect to the database (${e.code ?? e.message})`,
    hints[e.code ?? ""] ?? e.message,
  );
}
const { rows } = await client.query<{ encoding: string; version: string }>(
  "SELECT pg_encoding_to_char(encoding) AS encoding, current_setting('server_version') AS version FROM pg_database WHERE datname = current_database()",
);
await client.end();
const info = rows[0];
if (info?.encoding !== "UTF8") {
  fail(
    `Database encoding is ${info?.encoding}, not UTF8: Arabic text cannot be stored`,
    "Recreate it with docs/database-setup.sql (ENCODING 'UTF8').",
  );
}
ok(`Connected to PostgreSQL ${info.version} (UTF8)`);

// 4. migrations
try {
  execSync("npx prisma migrate deploy", { stdio: "pipe", env: process.env });
} catch (error) {
  const out = `${(error as { stdout?: Buffer }).stdout ?? ""}${(error as { stderr?: Buffer }).stderr ?? ""}`;
  fail(
    "Applying migrations failed",
    out.trim().split("\n").slice(-5).join("\n    "),
  );
}
ok("Database schema is up to date");

console.log("\n  All set. Start the API with:  npm run dev\n");
