import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

const SAFE_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** Correlation id: reuse a well-formed incoming X-Request-Id (e.g. from a proxy), else generate one. */
export function requestId(): RequestHandler {
    return (req, res, next) => {
        const incoming = req.get("x-request-id");
        const id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
        res.locals.requestId = id;
        res.setHeader("X-Request-Id", id);
        next();
    };
}

/**
 * One JSON line per request. Deliberately logs no headers, bodies or query strings:
 * chats are sensitive health data and headers carry tokens (reference guide, section 9).
 */
export function requestLog(enabled: boolean): RequestHandler {
    return (req, res, next) => {
        if (!enabled) return next();
        const start = process.hrtime.bigint();
        res.on("finish", () => {
            const entry = {
                level:
                    res.statusCode >= 500
                        ? "error"
                        : res.statusCode >= 400
                          ? "warn"
                          : "info",
                time: new Date().toISOString(),
                requestId: res.locals.requestId,
                method: req.method,
                path: req.originalUrl.split("?")[0],
                status: res.statusCode,
                durationMs: Number(
                    (process.hrtime.bigint() - start) / 1_000_000n,
                ),
                userId: req.userId,
            };
            console.log(JSON.stringify(entry));
        });
        next();
    };
}
