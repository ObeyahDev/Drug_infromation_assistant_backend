import request from "supertest";
import { describe, expect, it } from "vitest";
import { signUp, TEST_ORIGIN, useTestApp } from "../helpers/app.js";

describe("security middleware", () => {
    const { app } = useTestApp(
        {},
        { RATE_LIMIT_AUTH_PER_15MIN: "3", RATE_LIMIT_MESSAGES_PER_MIN: "2" },
    );

    it("allows CORS with credentials only for listed origins", async () => {
        const ok = await request(app)
            .options("/api/v1/auth/login")
            .set("Origin", TEST_ORIGIN)
            .set("Access-Control-Request-Method", "POST");
        expect(ok.headers["access-control-allow-origin"]).toBe(TEST_ORIGIN);
        expect(ok.headers["access-control-allow-credentials"]).toBe("true");

        const evil = await request(app)
            .options("/api/v1/auth/login")
            .set("Origin", "https://evil.example")
            .set("Access-Control-Request-Method", "POST");
        expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
    });

    it("sets security headers and a request id", async () => {
        const res = await request(app).get("/api/v1/health");
        expect(res.headers["x-content-type-options"]).toBe("nosniff");
        expect(res.headers["x-powered-by"]).toBeUndefined();
        expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);

        const echoed = await request(app)
            .get("/api/v1/health")
            .set("X-Request-Id", "trace-abc_123");
        expect(echoed.headers["x-request-id"]).toBe("trace-abc_123");
        const unsafe = await request(app)
            .get("/api/v1/health")
            .set("X-Request-Id", "bad id with spaces <script>");
        expect(unsafe.headers["x-request-id"]).not.toContain("<script>");
    });

    it("rate-limits login attempts per IP with the standard error format", async () => {
        const attempt = () =>
            request(app)
                .post("/api/v1/auth/login")
                .send({ email: "x@example.com", password: "wrong-password" });
        for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
        const blocked = await attempt();
        expect(blocked.status).toBe(429);
        expect(blocked.body).toEqual({
            success: false,
            error: {
                code: "RATE_LIMITED",
                message: "Too many requests, please slow down",
                details: null,
            },
        });
    });
});

describe("message rate limit", () => {
    const { app } = useTestApp({}, { RATE_LIMIT_MESSAGES_PER_MIN: "2" });

    it("limits questions per user, not per IP", async () => {
        const alice = await signUp(app, "Alice");
        const bob = await signUp(app, "Bob");
        const chatOf = async (auth: string) =>
            (
                await request(app)
                    .post("/api/v1/chats")
                    .set("Authorization", auth)
            ).body.data.chat.id as string;
        const aliceChat = await chatOf(alice.auth);
        const bobChat = await chatOf(bob.auth);
        const ask = (auth: string, chatId: string) =>
            request(app)
                .post(`/api/v1/chats/${chatId}/messages`)
                .set("Authorization", auth)
                .send({ content: "q", language: "en" });

        expect((await ask(alice.auth, aliceChat)).status).toBe(201);
        expect((await ask(alice.auth, aliceChat)).status).toBe(201);
        expect((await ask(alice.auth, aliceChat)).status).toBe(429);
        // Same IP, different user: unaffected.
        expect((await ask(bob.auth, bobChat)).status).toBe(201);
    });
});
