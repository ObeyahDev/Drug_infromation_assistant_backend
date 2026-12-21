import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { AppError } from "../../src/lib/errors.js";
import type {
    GoogleProfile,
    GoogleVerifier,
} from "../../src/modules/auth/google.js";
import { refreshCookieFrom, testEnv, useTestApp } from "../helpers/app.js";

/** Maps fake ID tokens to profiles, standing in for Google's signature check. */
class FakeGoogle implements GoogleVerifier {
    constructor(private readonly profiles: Record<string, GoogleProfile>) {}
    async verify(idToken: string) {
        const profile = this.profiles[idToken];
        if (!profile)
            throw new AppError(
                "GOOGLE_TOKEN_INVALID",
                "Google sign-in could not be verified",
            );
        return profile;
    }
}

const mona: GoogleProfile = {
    sub: "g-123",
    email: "mona@example.com",
    emailVerified: true,
    name: "منى",
    picture: "https://lh3.example/p.jpg",
};

describe("Google sign-in", () => {
    const { app, db } = useTestApp({
        googleVerifier: new FakeGoogle({
            "token-mona": mona,
            "token-mona-new-email": { ...mona, email: "mona.new@example.com" },
            "token-unverified": {
                ...mona,
                sub: "g-999",
                email: "u@example.com",
                emailVerified: false,
            },
            "token-sara": {
                sub: "g-sara",
                email: "sara@example.com",
                emailVerified: true,
                name: "Sara",
                picture: undefined,
            },
        }),
    });

    const google = (idToken: string) =>
        request(app).post("/api/v1/auth/google").send({ idToken });

    it("creates a new Google-only user on first sign-in", async () => {
        const res = await google("token-mona");
        expect(res.status).toBe(200);
        expect(res.body.data.isNewUser).toBe(true);
        expect(res.body.data.user).toMatchObject({
            name: "منى",
            email: "mona@example.com",
            emailVerified: true,
            hasPassword: false,
            avatarUrl: mona.picture,
        });
        expect(refreshCookieFrom(res)).toBeDefined();

        const user = await db.user.findUniqueOrThrow({
            where: { email: "mona@example.com" },
            include: { identities: true },
        });
        expect(user.passwordHash).toBeNull();
        expect(user.identities).toEqual([
            expect.objectContaining({
                provider: "google",
                providerUserId: "g-123",
            }),
        ]);
    });

    it("signs the same user in again by Google sub, even if their email changed", async () => {
        const first = await google("token-mona");
        const again = await google("token-mona-new-email");
        expect(again.status).toBe(200);
        expect(again.body.data.isNewUser).toBe(false);
        expect(again.body.data.user.id).toBe(first.body.data.user.id);
        expect(await db.user.count()).toBe(1);
    });

    it("links to an existing local account with the same email and drops its unverified password", async () => {
        const local = await request(app)
            .post("/api/v1/auth/register")
            .send({
                name: "Sara",
                email: "sara@example.com",
                password: "local-password-1",
            });
        const oldRefresh = refreshCookieFrom(local);

        const res = await google("token-sara");
        expect(res.status).toBe(200);
        expect(res.body.data.isNewUser).toBe(false);
        expect(res.body.data.user.id).toBe(local.body.data.user.id);
        expect(res.body.data.user).toMatchObject({
            emailVerified: true,
            hasPassword: false,
        });

        // Sessions created with the unverified password are gone, and so is the password.
        expect(
            (
                await request(app)
                    .post("/api/v1/auth/refresh")
                    .set("Cookie", `refresh_token=${oldRefresh}`)
            ).status,
        ).toBe(401);
        const login = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: "sara@example.com", password: "local-password-1" });
        expect(login.body.error.code).toBe("PASSWORD_NOT_SET");

        const identities = await db.authIdentity.findMany({
            where: { userId: res.body.data.user.id },
        });
        expect(identities.map((i) => i.provider).sort()).toEqual([
            "google",
            "local",
        ]);
    });

    it("keeps the password when linking to an already verified account", async () => {
        const user = await db.user.create({
            data: {
                name: "S",
                email: "sara@example.com",
                emailVerified: true,
                passwordHash: "kept-hash",
            },
        });
        await google("token-sara");
        expect(
            (await db.user.findUniqueOrThrow({ where: { id: user.id } }))
                .passwordHash,
        ).toBe("kept-hash");
    });

    it("rejects unverified Google emails and invalid tokens", async () => {
        const unverified = await google("token-unverified");
        expect(unverified.status).toBe(401);
        expect(unverified.body.error.code).toBe("GOOGLE_TOKEN_INVALID");

        const forged = await google("forged");
        expect(forged.status).toBe(401);
        expect(forged.body.error.code).toBe("GOOGLE_TOKEN_INVALID");

        expect(
            (await request(app).post("/api/v1/auth/google").send({})).body.error
                .code,
        ).toBe("VALIDATION_ERROR");
        expect(await db.user.count()).toBe(0);
    });

    it("answers 503 GOOGLE_AUTH_DISABLED when GOOGLE_CLIENT_ID is not configured", async () => {
        const unconfigured = createApp({ env: testEnv(), db });
        const res = await request(unconfigured)
            .post("/api/v1/auth/google")
            .send({ idToken: "x" });
        expect(res.status).toBe(503);
        expect(res.body.error.code).toBe("GOOGLE_AUTH_DISABLED");
    });
});
