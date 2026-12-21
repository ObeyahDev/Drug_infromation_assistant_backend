import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AppError } from "../../src/lib/errors.js";
import {
    errorHandler,
    notFoundHandler,
} from "../../src/middlewares/error-handler.js";

function buildApp() {
    const app = express();
    app.use(express.json({ limit: "1kb" }));
    app.get("/app-error", () => {
        throw new AppError("EMAIL_TAKEN", "Email is already registered");
    });
    app.get("/zod-error", () => {
        z.object({ email: z.email() }).parse({ email: "not-an-email" });
    });
    app.get("/crash", () => {
        throw new Error("database password is hunter2");
    });
    app.post("/echo", (req, res) => {
        res.json(req.body);
    });
    app.use(notFoundHandler);
    app.use(errorHandler);
    return app;
}

describe("errorHandler", () => {
    const app = buildApp();

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("maps AppError to its status and code", async () => {
        const res = await request(app).get("/app-error");
        expect(res.status).toBe(409);
        expect(res.body).toEqual({
            success: false,
            error: {
                code: "EMAIL_TAKEN",
                message: "Email is already registered",
                details: null,
            },
        });
    });

    it("maps ZodError to VALIDATION_ERROR with field details", async () => {
        const res = await request(app).get("/zod-error");
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
        expect(res.body.error.details[0].path).toBe("email");
    });

    it("maps oversized bodies to 413 VALIDATION_ERROR", async () => {
        const res = await request(app)
            .post("/echo")
            .send({ text: "x".repeat(2000) });
        expect(res.status).toBe(413);
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("hides unexpected error details from the client", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const res = await request(app).get("/crash");
        expect(res.status).toBe(500);
        expect(res.body).toEqual({
            success: false,
            error: {
                code: "INTERNAL_ERROR",
                message: "Unexpected error",
                details: null,
            },
        });
        expect(JSON.stringify(res.body)).not.toContain("hunter2");
    });
});
