import request from "supertest";
import { describe, expect, it } from "vitest";
import { refreshCookieFrom, TEST_ORIGIN, useTestApp } from "../helpers/app.js";

const creds = {
    name: "Sara",
    email: "Sara@Example.com",
    password: "correct-horse-battery",
};

describe("local auth", () => {
    const { app, db } = useTestApp();

    async function register(body: object = creds) {
        return request(app).post("/api/v1/auth/register").send(body);
    }

    it("registers, normalizes email, hashes password, sets refresh cookie", async () => {
        const res = await register();
        expect(res.status).toBe(201);
        expect(res.body.data.user).toMatchObject({
            name: "Sara",
            email: "sara@example.com",
            hasPassword: true,
            preferredLanguage: "ar",
        });
        expect(res.body.data.accessToken).toEqual(expect.any(String));
        expect(JSON.stringify(res.body)).not.toMatch(/password_?hash|argon2/i);

        const cookie = (res.headers["set-cookie"] as unknown as string[]).join(
            ";",
        );
        expect(cookie).toMatch(/HttpOnly/i);
        expect(cookie).toMatch(/SameSite=Strict/i);
        expect(cookie).toMatch(/Path=\/api\/v1\/auth/);

        const user = await db.user.findUniqueOrThrow({
            where: { email: "sara@example.com" },
            include: { identities: true },
        });
        expect(user.passwordHash).toMatch(/^\$argon2id\$/);
        expect(user.identities).toEqual([
            expect.objectContaining({ provider: "local" }),
        ]);
    });

    it("rejects duplicate email (case-insensitive) with EMAIL_TAKEN", async () => {
        await register();
        const res = await register({ ...creds, email: "SARA@example.com" });
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe("EMAIL_TAKEN");
    });

    it("validates register input", async () => {
        const res = await register({
            name: "",
            email: "nope",
            password: "short",
        });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
        expect(
            res.body.error.details.map((d: { path: string }) => d.path).sort(),
        ).toEqual(["email", "name", "password"]);
    });

    it("logs in with correct password; same error for wrong password and unknown email", async () => {
        await register();
        const ok = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: "sara@example.com", password: creds.password });
        expect(ok.status).toBe(200);
        expect(refreshCookieFrom(ok)).toBeDefined();

        const wrong = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: "sara@example.com", password: "wrong-password" });
        const unknown = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: "ghost@example.com", password: "wrong-password" });
        expect(wrong.status).toBe(401);
        expect(unknown.status).toBe(401);
        expect(wrong.body).toEqual(unknown.body);
        expect(wrong.body.error.code).toBe("INVALID_CREDENTIALS");
    });

    it("returns PASSWORD_NOT_SET for a Google-only account", async () => {
        await db.user.create({
            data: { name: "G", email: "g@example.com", emailVerified: true },
        });
        const res = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: "g@example.com", password: "anything-here" });
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe("PASSWORD_NOT_SET");
    });

    it("GET /auth/me requires a valid bearer token", async () => {
        const { body } = await register();
        const ok = await request(app)
            .get("/api/v1/auth/me")
            .set("Authorization", `Bearer ${body.data.accessToken}`);
        expect(ok.status).toBe(200);
        expect(ok.body.data.user.email).toBe("sara@example.com");

        expect((await request(app).get("/api/v1/auth/me")).status).toBe(401);
        const tampered = `${body.data.accessToken.slice(0, -2)}xx`;
        const bad = await request(app)
            .get("/api/v1/auth/me")
            .set("Authorization", `Bearer ${tampered}`);
        expect(bad.status).toBe(401);
        expect(bad.body.error.code).toBe("UNAUTHORIZED");
    });

    it("refresh rotates the token; reusing an old token revokes all sessions", async () => {
        const first = refreshCookieFrom(await register());
        const r1 = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", `refresh_token=${first}`);
        expect(r1.status).toBe(200);
        expect(r1.body.data.accessToken).toEqual(expect.any(String));
        const second = refreshCookieFrom(r1);
        expect(second).toBeDefined();
        expect(second).not.toBe(first);

        // Replaying the first (already rotated) token = theft signal.
        const replay = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", `refresh_token=${first}`);
        expect(replay.status).toBe(401);
        expect(replay.body.error.code).toBe("REFRESH_TOKEN_INVALID");

        // ...which also kills the legitimate newer token.
        const afterReuse = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", `refresh_token=${second}`);
        expect(afterReuse.status).toBe(401);
    });

    it("refresh rejects missing, unknown and expired tokens", async () => {
        expect((await request(app).post("/api/v1/auth/refresh")).status).toBe(
            401,
        );
        expect(
            (
                await request(app)
                    .post("/api/v1/auth/refresh")
                    .set("Cookie", "refresh_token=nope")
            ).status,
        ).toBe(401);

        const token = refreshCookieFrom(await register());
        await db.refreshToken.updateMany({
            data: { expiresAt: new Date(Date.now() - 1000) },
        });
        expect(
            (
                await request(app)
                    .post("/api/v1/auth/refresh")
                    .set("Cookie", `refresh_token=${token}`)
            ).status,
        ).toBe(401);
    });

    it("rejects refresh from a foreign Origin", async () => {
        const token = refreshCookieFrom(await register());
        const evil = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Origin", "https://evil.example")
            .set("Cookie", `refresh_token=${token}`);
        expect(evil.status).toBe(403);
        expect(evil.body.error.code).toBe("FORBIDDEN");
        const good = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Origin", TEST_ORIGIN)
            .set("Cookie", `refresh_token=${token}`);
        expect(good.status).toBe(200);
    });

    it("logout revokes the refresh token and clears the cookie", async () => {
        const token = refreshCookieFrom(await register());
        const out = await request(app)
            .post("/api/v1/auth/logout")
            .set("Cookie", `refresh_token=${token}`);
        expect(out.status).toBe(200);
        expect(
            (out.headers["set-cookie"] as unknown as string[]).join(";"),
        ).toMatch(/refresh_token=;/);
        expect(
            (
                await request(app)
                    .post("/api/v1/auth/refresh")
                    .set("Cookie", `refresh_token=${token}`)
            ).status,
        ).toBe(401);
        // Idempotent without a cookie.
        expect((await request(app).post("/api/v1/auth/logout")).status).toBe(
            200,
        );
    });

    it("PATCH /users/me updates name and preferred language", async () => {
        const { body } = await register();
        const auth = `Bearer ${body.data.accessToken}`;
        const res = await request(app)
            .patch("/api/v1/users/me")
            .set("Authorization", auth)
            .send({ name: "سارة", preferredLanguage: "en" });
        expect(res.status).toBe(200);
        expect(res.body.data.user).toMatchObject({
            name: "سارة",
            preferredLanguage: "en",
        });

        const empty = await request(app)
            .patch("/api/v1/users/me")
            .set("Authorization", auth)
            .send({});
        expect(empty.status).toBe(400);
        expect(
            (await request(app).patch("/api/v1/users/me").send({ name: "x" }))
                .status,
        ).toBe(401);
    });
});
