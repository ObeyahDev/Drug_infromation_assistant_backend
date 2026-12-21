import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import type { Env } from "./config/env.js";
import type { Db } from "./lib/prisma.js";
import { requireAdmin, requireAuth } from "./middlewares/auth.js";
import { errorHandler, notFoundHandler } from "./middlewares/error-handler.js";
import { authRateLimit, messageRateLimit } from "./middlewares/rate-limit.js";
import { requestId, requestLog } from "./middlewares/request-context.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import {
  DisabledGoogleVerifier,
  GoogleIdTokenVerifier,
  type GoogleVerifier,
} from "./modules/auth/google.js";
import { chatsRouter } from "./modules/chats/chats.routes.js";
import { ChatsService } from "./modules/chats/chats.service.js";
import { adminDrugsRouter } from "./modules/drugs/drugs.routes.js";
import { DrugsService } from "./modules/drugs/drugs.service.js";
import { messagesRouter } from "./modules/messages/messages.routes.js";
import { MessagesService } from "./modules/messages/messages.service.js";
import { ocrRouter } from "./modules/ocr/ocr.routes.js";
import { ttsRouter } from "./modules/tts/tts.routes.js";
import { createRagClient } from "./modules/rag/index.js";
import type { RagClient } from "./modules/rag/rag.types.js";
import { usersRouter } from "./modules/users/users.routes.js";

export interface AppDeps {
  env: Env;
  db: Db;
  /** Override in tests; defaults to real Google verification (or disabled if no client ID). */
  googleVerifier?: GoogleVerifier;
  /** Override in tests; defaults to RAG_MODE (mock or http). */
  ragClient?: RagClient;
}

export function createApp(deps: AppDeps) {
  const { env, db } = deps;
  const auth = new AuthService(db, env);
  const google =
    deps.googleVerifier ??
    (env.GOOGLE_CLIENT_ID
      ? new GoogleIdTokenVerifier(env.GOOGLE_CLIENT_ID)
      : new DisabledGoogleVerifier());
  const rag = deps.ragClient ?? createRagClient(env);

  const app = express();
  app.disable("x-powered-by");
  if (env.TRUST_PROXY_HOPS > 0) app.set("trust proxy", env.TRUST_PROXY_HOPS);

  app.use(requestId());
  app.use(requestLog(env.LOG_REQUESTS));
  app.use(helmet());
  app.use(
    cors({
      // Unlisted origins get no CORS headers, so the browser blocks the response.
      origin: env.CORS_ORIGINS,
      credentials: true, // refresh-token cookie
      methods: ["GET", "POST", "PATCH", "DELETE"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id"],
      exposedHeaders: ["X-Request-Id", "RateLimit", "RateLimit-Policy"],
      maxAge: 600,
    }),
  );
  // Larger JSON body limit strictly scoped to OCR image uploads (text routes stay at 100kb).
  app.use("/api/v1/ocr", express.json({ limit: "8mb" }));
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());

  const api = express.Router();

  api.get("/health", async (_req, res) => {
    let database: "ok" | "unavailable" = "ok";
    try {
      await db.$queryRaw`SELECT 1`;
    } catch {
      database = "unavailable";
    }
    const status = database === "ok" ? "ok" : "degraded";
    res.status(database === "ok" ? 200 : 503).json({
      success: database === "ok",
      data: { status, database, uptimeSeconds: Math.round(process.uptime()) },
    });
  });

  api.use(
    "/auth",
    authRouter({
      env,
      db,
      auth,
      google,
      rateLimit: authRateLimit(env.RATE_LIMIT_AUTH_PER_15MIN),
    }),
  );
  api.use("/users", usersRouter({ db, accessTokens: auth.accessTokens }));

  const drugsService = new DrugsService(db);

  api.use(
    "/admin/drugs",
    requireAuth(auth.accessTokens),
    requireAdmin(db),
    adminDrugsRouter({ drugs: drugsService }),
  );

  api.use(
    "/ocr",
    requireAuth(auth.accessTokens),
    ocrRouter({
      env,
      rateLimit: messageRateLimit(env.RATE_LIMIT_MESSAGES_PER_MIN),
    }),
  );

  api.use(
    "/tts",
    requireAuth(auth.accessTokens),
    ttsRouter({
      rateLimit: messageRateLimit(env.RATE_LIMIT_MESSAGES_PER_MIN),
    }),
  );

  const messages = messagesRouter({
    messages: new MessagesService(
      db,
      rag,
      env.RAG_CONTEXT_MAX_MESSAGES,
      drugsService,
      env,
    ),
    maxChars: env.MESSAGE_MAX_CHARS,
    rateLimit: messageRateLimit(env.RATE_LIMIT_MESSAGES_PER_MIN),
  });
  api.use(
    "/chats",
    requireAuth(auth.accessTokens),
    chatsRouter({ chats: new ChatsService(db), messages }),
  );

  app.use("/api/v1", api);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
