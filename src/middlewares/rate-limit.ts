import type { RequestHandler } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { AppError } from "../lib/errors.js";

// In-memory store: correct for a single server process. With several instances behind a
// load balancer, switch to a shared store (e.g. Redis) so limits apply across instances.

function limiter(options: {
    windowMs: number;
    limit: number;
    byUser?: boolean;
}): RequestHandler {
    return rateLimit({
        windowMs: options.windowMs,
        limit: options.limit,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        keyGenerator: (req) =>
            options.byUser && req.userId
                ? `user:${req.userId}`
                : ipKeyGenerator(req.ip ?? ""),
        handler: (_req, _res, next) =>
            next(
                new AppError(
                    "RATE_LIMITED",
                    "Too many requests, please slow down",
                ),
            ),
    });
}

/** Login / register / Google / refresh: brute-force and credential-stuffing protection, per IP. */
export function authRateLimit(limitPer15Min: number): RequestHandler {
    return limiter({ windowMs: 15 * 60 * 1000, limit: limitPer15Min });
}

/** Questions cost an LLM call each: per signed-in user. Mount after requireAuth. */
export function messageRateLimit(limitPerMinute: number): RequestHandler {
    return limiter({
        windowMs: 60 * 1000,
        limit: limitPerMinute,
        byUser: true,
    });
}
