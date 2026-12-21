import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError, errorBody } from "../lib/errors.js";

export function notFoundHandler(_req: Request, res: Response) {
    res.status(404).json(errorBody("NOT_FOUND", "Route not found"));
}

/** Last middleware: maps known errors to the standard format and never leaks stack traces. */
export function errorHandler(
    err: unknown,
    req: Request,
    res: Response,
    _next: NextFunction,
) {
    if (err instanceof AppError) {
        res.status(err.status).json(
            errorBody(err.code, err.message, err.details),
        );
        return;
    }

    if (err instanceof ZodError) {
        const details = err.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
        }));
        res.status(400).json(
            errorBody("VALIDATION_ERROR", "Request validation failed", details),
        );
        return;
    }

    // body-parser errors carry an HTTP status (400 malformed JSON, 413 too large).
    if (isHttpClientError(err)) {
        const message =
            err.type === "entity.too.large"
                ? "Request body too large"
                : "Malformed request body";
        res.status(err.status).json(errorBody("VALIDATION_ERROR", message));
        return;
    }

    console.error(
        JSON.stringify({
            level: "error",
            requestId: res.locals.requestId,
            path: req.originalUrl.split("?")[0],
            error: String(err),
        }),
    );
    if (err instanceof Error && err.stack) console.error(err.stack);
    res.status(500).json(errorBody("INTERNAL_ERROR", "Unexpected error"));
}

function isHttpClientError(
    err: unknown,
): err is { status: number; type?: string } {
    if (typeof err !== "object" || err === null || !("status" in err))
        return false;
    const status = (err as { status: unknown }).status;
    return typeof status === "number" && status >= 400 && status < 500;
}
