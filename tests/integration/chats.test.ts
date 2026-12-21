import request, { type Response } from "supertest";
import { describe, expect, it } from "vitest";
import { signUp, useTestApp } from "../helpers/app.js";

describe("chats", () => {
    const { app, db } = useTestApp();

    it("requires authentication", async () => {
        expect((await request(app).get("/api/v1/chats")).status).toBe(401);
        expect((await request(app).post("/api/v1/chats")).status).toBe(401);
    });

    it("creates an untitled chat or one with a title, and gets it back", async () => {
        const { auth } = await signUp(app);
        const untitled = await request(app)
            .post("/api/v1/chats")
            .set("Authorization", auth);
        expect(untitled.status).toBe(201);
        expect(untitled.body.data.chat).toMatchObject({
            id: expect.any(String),
            title: null,
        });

        const named = await request(app)
            .post("/api/v1/chats")
            .set("Authorization", auth)
            .send({ title: "  أدوية الضغط  " });
        expect(named.body.data.chat.title).toBe("أدوية الضغط");

        const got = await request(app)
            .get(`/api/v1/chats/${named.body.data.chat.id}`)
            .set("Authorization", auth);
        expect(got.status).toBe(200);
        expect(got.body.data.chat.title).toBe("أدوية الضغط");
    });

    it("renames without changing the history order, and deletes with cascade", async () => {
        const { auth } = await signUp(app);
        const { body } = await request(app)
            .post("/api/v1/chats")
            .set("Authorization", auth);
        const id = body.data.chat.id as string;
        const before = await db.chat.findUniqueOrThrow({ where: { id } });

        const renamed = await request(app)
            .patch(`/api/v1/chats/${id}`)
            .set("Authorization", auth)
            .send({ title: "Aspirin" });
        expect(renamed.status).toBe(200);
        expect(renamed.body.data.chat.title).toBe("Aspirin");
        expect(renamed.body.data.chat.updatedAt).toBe(
            before.updatedAt.toISOString(),
        );

        expect(
            (
                await request(app)
                    .patch(`/api/v1/chats/${id}`)
                    .set("Authorization", auth)
                    .send({ title: "" })
            ).status,
        ).toBe(400);

        await db.message.create({
            data: {
                chatId: id,
                role: "user",
                content: "q",
                language: "en",
                status: "completed",
            },
        });
        const del = await request(app)
            .delete(`/api/v1/chats/${id}`)
            .set("Authorization", auth);
        expect(del.status).toBe(200);
        expect(await db.message.count()).toBe(0);
        expect(
            (
                await request(app)
                    .get(`/api/v1/chats/${id}`)
                    .set("Authorization", auth)
            ).status,
        ).toBe(404);
    });

    it("returns 404 for another user's chat on every route and never lists it", async () => {
        const alice = await signUp(app, "Alice");
        const bob = await signUp(app, "Bob");
        const { body } = await request(app)
            .post("/api/v1/chats")
            .set("Authorization", alice.auth)
            .send({ title: "private" });
        const id = body.data.chat.id as string;

        for (const res of [
            await request(app)
                .get(`/api/v1/chats/${id}`)
                .set("Authorization", bob.auth),
            await request(app)
                .patch(`/api/v1/chats/${id}`)
                .set("Authorization", bob.auth)
                .send({ title: "pwned" }),
            await request(app)
                .delete(`/api/v1/chats/${id}`)
                .set("Authorization", bob.auth),
        ]) {
            expect(res.status).toBe(404);
            expect(res.body.error.code).toBe("NOT_FOUND");
        }
        expect(
            (
                await request(app)
                    .get("/api/v1/chats")
                    .set("Authorization", bob.auth)
            ).body.data.items,
        ).toEqual([]);
        expect((await db.chat.findUniqueOrThrow({ where: { id } })).title).toBe(
            "private",
        );
    });

    it("treats a non-UUID chat id as not found", async () => {
        const { auth } = await signUp(app);
        expect(
            (
                await request(app)
                    .get("/api/v1/chats/not-a-uuid")
                    .set("Authorization", auth)
            ).status,
        ).toBe(404);
    });

    it("paginates newest-first with a cursor, without skipping rows that share a timestamp", async () => {
        const { auth, userId } = await signUp(app);
        const same = new Date("2026-01-01T00:00:00Z");
        // 5 chats with the identical updatedAt + 2 newer ones.
        await db.chat.createMany({
            data: Array.from({ length: 5 }, (_, i) => ({
                userId,
                title: `same-${i}`,
                updatedAt: same,
            })),
        });
        await db.chat.create({
            data: {
                userId,
                title: "newer",
                updatedAt: new Date("2026-02-01T00:00:00Z"),
            },
        });
        await db.chat.create({
            data: {
                userId,
                title: "newest",
                updatedAt: new Date("2026-03-01T00:00:00Z"),
            },
        });

        const seen: string[] = [];
        let cursor: string | null = null;
        let pages = 0;
        do {
            const res: Response = await request(app)
                .get("/api/v1/chats")
                .query({ limit: 3, ...(cursor ? { cursor } : {}) })
                .set("Authorization", auth);
            expect(res.status).toBe(200);
            seen.push(
                ...res.body.data.items.map((c: { title: string }) => c.title),
            );
            cursor = res.body.data.nextCursor;
            pages += 1;
        } while (cursor && pages < 10);

        expect(pages).toBe(3);
        expect(seen.slice(0, 2)).toEqual(["newest", "newer"]);
        expect(new Set(seen).size).toBe(7);
    });

    it("validates limit and cursor", async () => {
        const { auth } = await signUp(app);
        expect(
            (
                await request(app)
                    .get("/api/v1/chats?limit=51")
                    .set("Authorization", auth)
            ).status,
        ).toBe(400);
        expect(
            (
                await request(app)
                    .get("/api/v1/chats?limit=0")
                    .set("Authorization", auth)
            ).status,
        ).toBe(400);
        const bad = await request(app)
            .get("/api/v1/chats?cursor=garbage")
            .set("Authorization", auth);
        expect(bad.status).toBe(400);
        expect(bad.body.error.code).toBe("VALIDATION_ERROR");
    });
});
