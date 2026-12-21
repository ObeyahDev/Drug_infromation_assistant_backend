import { Router, type RequestHandler, type Response } from "express";
import type { Env } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import type { Db } from "../../lib/prisma.js";
import {
  currentUserId,
  requireAllowedOrigin,
  requireAuth,
} from "../../middlewares/auth.js";
import { toPublicUser } from "../users/user.dto.js";
import {
  googleLoginSchema,
  loginSchema,
  registerSchema,
} from "./auth.schemas.js";
import type { AuthService, Session } from "./auth.service.js";
import type { GoogleVerifier } from "./google.js";

export const REFRESH_COOKIE = "refresh_token";
const COOKIE_PATH = "/api/v1/auth";

export function sendSession(
  res: Response,
  env: Env,
  session: Session,
  status = 200,
  extra: Record<string, unknown> = {},
) {
  res.cookie(REFRESH_COOKIE, session.refreshToken, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: "strict",
    path: COOKIE_PATH,
    expires: session.refreshExpiresAt,
  });
  res
    .status(status)
    .json({
      success: true,
      data: {
        user: toPublicUser(session.user),
        accessToken: session.accessToken,
        ...extra,
      },
    });
}

function clearSessionCookie(res: Response, env: Env) {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: "strict",
    path: COOKIE_PATH,
  });
}

function readRefreshCookie(cookies: unknown): string | undefined {
  const value = (cookies as Record<string, unknown> | undefined)?.[
    REFRESH_COOKIE
  ];
  return typeof value === "string" ? value : undefined;
}

export function authRouter(deps: {
  env: Env;
  db: Db;
  auth: AuthService;
  google: GoogleVerifier;
  rateLimit: RequestHandler;
}) {
  const { env, db, auth, google, rateLimit } = deps;
  const router = Router();
  const cookieOriginCheck = requireAllowedOrigin(env.CORS_ORIGINS);

  router.post("/register", rateLimit, async (req, res) => {
    const input = registerSchema.parse(req.body);
    sendSession(res, env, await auth.register(input), 201);
  });

  router.post("/login", rateLimit, async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    sendSession(res, env, await auth.login(email, password));
  });

  router.post("/google", rateLimit, async (req, res) => {
    const { idToken } = googleLoginSchema.parse(req.body);
    const profile = await google.verify(idToken);
    const { isNewUser, ...session } = await auth.loginWithGoogle(profile);
    sendSession(res, env, session, 200, { isNewUser });
  });

  router.post("/refresh", rateLimit, cookieOriginCheck, async (req, res) => {
    try {
      sendSession(res, env, await auth.refresh(readRefreshCookie(req.cookies)));
    } catch (error) {
      if (error instanceof AppError && error.code === "REFRESH_TOKEN_INVALID")
        clearSessionCookie(res, env);
      throw error;
    }
  });

  router.post("/logout", cookieOriginCheck, async (req, res) => {
    await auth.logout(readRefreshCookie(req.cookies));
    clearSessionCookie(res, env);
    res.json({ success: true, data: null });
  });

  router.get("/me", requireAuth(auth.accessTokens), async (req, res) => {
    const user = await db.user.findUnique({
      where: { id: currentUserId(req) },
    });
    if (!user) throw new AppError("UNAUTHORIZED", "Account no longer exists");
    res.json({ success: true, data: { user: toPublicUser(user) } });
  });

  return router;
}
