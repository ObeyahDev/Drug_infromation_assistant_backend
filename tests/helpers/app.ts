import request, { type Response } from "supertest";
import { createApp, type AppDeps } from "../../src/app.js";
import { parseEnv, type Env } from "../../src/config/env.js";
import { testDatabaseUrl, useTestDb } from "./db.js";

export const TEST_ORIGIN = "http://localhost:5173";

export function testEnv(overrides: Record<string, string> = {}): Env {
  return parseEnv({
    NODE_ENV: "test",
    DATABASE_URL: testDatabaseUrl(),
    JWT_SECRET: "test-secret-test-secret-test-secret-123",
    COOKIE_SECURE: "false",
    CORS_ORIGINS: TEST_ORIGIN,
    LOG_REQUESTS: "false",
    RATE_LIMIT_AUTH_PER_15MIN: "1000",
    RATE_LIMIT_MESSAGES_PER_MIN: "1000",
    ...overrides,
  });
}

/** Builds the app against the shared test database. Call at the top of a describe block. */
export function useTestApp(
  extra: Partial<Omit<AppDeps, "env" | "db">> = {},
  envOverrides: Record<string, string> = {},
) {
  const db = useTestDb();
  const env = testEnv(envOverrides);
  const app = createApp({ env, db, ...extra });
  return { app, db, env };
}

let userCounter = 0;

/** Registers a fresh user and returns a ready Authorization header value. */
export async function signUp(
  app: Parameters<typeof request>[0],
  name = "User",
) {
  userCounter += 1;
  const res = await request(app)
    .post("/api/v1/auth/register")
    .send({
      name,
      email: `user${userCounter}-${Date.now()}@example.com`,
      password: "password-12345",
    });
  if (res.status !== 201)
    throw new Error(`signUp failed: ${res.status} ${JSON.stringify(res.body)}`);
  return {
    auth: `Bearer ${res.body.data.accessToken as string}`,
    userId: res.body.data.user.id as string,
  };
}

/** Extracts the raw refresh token value from a Set-Cookie header. */
export function refreshCookieFrom(res: Response): string | undefined {
  const header = res.headers["set-cookie"] as unknown;
  const cookies = Array.isArray(header)
    ? (header as string[])
    : typeof header === "string"
      ? [header]
      : [];
  const match = cookies
    .map((c) => /^refresh_token=([^;]*)/.exec(c))
    .find(Boolean);
  return match?.[1] || undefined;
}
