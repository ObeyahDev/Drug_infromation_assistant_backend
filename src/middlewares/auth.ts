import type { NextFunction, Request, RequestHandler, Response } from "express";
import { AppError } from "../lib/errors.js";
import type { Db } from "../lib/prisma.js";
import type { AccessTokens } from "../modules/auth/tokens.js";

export function requireAuth(tokens: AccessTokens): RequestHandler {
    return async (req: Request, _res: Response, next: NextFunction) => {
        const header = req.get("authorization") ?? "";
        const match = /^Bearer\s+(\S+)$/i.exec(header);
        const userId = match?.[1] ? await tokens.verify(match[1]) : null;
        if (!userId) {
            next(
                new AppError("UNAUTHORIZED", "Missing or invalid access token"),
            );
            return;
        }
        req.userId = userId;
        next();
    };
}

/** Only call after requireAuth. */
export function currentUserId(req: Request): string {
    if (!req.userId)
        throw new AppError("UNAUTHORIZED", "Missing or invalid access token");
    return req.userId;
}

/** Only call after requireAuth. Re-checks the live role from PostgreSQL so revocations take effect immediately. */
export function requireAdmin(db: Db): RequestHandler {
    return async (req: Request, _res: Response, next: NextFunction) => {
        const userId = currentUserId(req);
        const user = await db.user.findUnique({
            where: { id: userId },
            select: { role: true },
        });
        if (!user) {
            next(new AppError("UNAUTHORIZED", "Account no longer exists"));
            return;
        }
        if (user.role !== "admin") {
            next(new AppError("FORBIDDEN", "Admin access required"));
            return;
        }
        next();
    };
}

/**
 * CSRF defence for cookie-authenticated routes (/auth/refresh, /auth/logout):
 * a browser always sends Origin on cross-site POSTs, so reject any origin not allow-listed.
 * Requests without Origin (curl, Postman, server-to-server) are allowed; SameSite covers them.
 */
export function requireAllowedOrigin(allowed: string[]): RequestHandler {
    return (req, _res, next) => {
        const origin = req.get("origin");
        if (origin && !allowed.includes(origin)) {
            next(new AppError("FORBIDDEN", "Origin not allowed"));
            return;
        }
        next();
    };
}
