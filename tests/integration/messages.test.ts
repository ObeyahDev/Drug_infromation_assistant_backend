import request from "supertest";
import { describe, expect, it } from "vitest";
import { AppError } from "../../src/lib/errors.js";
import { MockRagClient } from "../../src/modules/rag/mock-rag.client.js";
import type {
    RagAnswer,
    RagClient,
    RagQuery,
} from "../../src/modules/rag/rag.types.js";
import { signUp, useTestApp } from "../helpers/app.js";

/** Records every query and delegates to the mock, or to a hook a test installs. */
class SpyRag implements RagClient {
    queries: RagQuery[] = [];
    hook: ((q: RagQuery) => Promise<RagAnswer>) | undefined;
    private readonly mock = new MockRagClient();
    async query(q: RagQuery) {
        this.queries.push(structuredClone(q));
        return this.hook ? this.hook(q) : this.mock.query(q);
    }
}

describe("messages", () => {
    const rag = new SpyRag();
    const { app, db } = useTestApp(
        { ragClient: rag },
        { RAG_CONTEXT_MAX_MESSAGES: "4" },
    );

    async function newChat(auth: string) {
        rag.queries = [];
        rag.hook = undefined;
        const res = await request(app)
            .post("/api/v1/chats")
            .set("Authorization", auth);
        return res.body.data.chat.id as string;
    }
    const send = (auth: string, chatId: string, body: object) =>
        request(app)
            .post(`/api/v1/chats/${chatId}/messages`)
            .set("Authorization", auth)
            .send(body);

    it("saves the question and the answer with sources, and titles the chat from the first question", async () => {
        const { auth } = await signUp(app);
        const chatId = await newChat(auth);
        const question =
            "ما هي الآثار الجانبية للباراسيتامول عند الاستخدام لفترات طويلة ومع أدوية أخرى؟";

        const res = await send(auth, chatId, {
            content: question,
            language: "ar",
        });
        expect(res.status).toBe(201);
        expect(res.body.data.userMessage).toMatchObject({
            role: "user",
            content: question,
            language: "ar",
            status: "completed",
        });
        expect(res.body.data.assistantMessage).toMatchObject({
            role: "assistant",
            language: "ar",
            status: "completed",
            insufficientEvidence: false,
        });
        expect(res.body.data.assistantMessage.content).toContain("رد تجريبي");
        expect(res.body.data.sources).toEqual([
            expect.objectContaining({
                documentId: "mock-doc-1",
                chunkId: "mock-chunk-1",
            }),
        ]);
        expect(res.body.data.insufficientEvidence).toBe(false);

        const chat = await request(app)
            .get(`/api/v1/chats/${chatId}`)
            .set("Authorization", auth);
        expect(chat.body.data.chat.title).toBe(
            `${Array.from(question).slice(0, 50).join("").trimEnd()}…`,
        );

        await send(auth, chatId, {
            content: "second question",
            language: "en",
        });
        expect(
            (
                await request(app)
                    .get(`/api/v1/chats/${chatId}`)
                    .set("Authorization", auth)
            ).body.data.chat.title,
        ).toBe(chat.body.data.chat.title);
    });

    it("falls back to the user's preferred language when none is sent", async () => {
        const { auth } = await signUp(app);
        const chatId = await newChat(auth);
        await request(app)
            .patch("/api/v1/users/me")
            .set("Authorization", auth)
            .send({ preferredLanguage: "en" });
        const res = await send(auth, chatId, { content: "What is aspirin?" });
        expect(res.body.data.userMessage.language).toBe("en");
        expect(rag.queries[0]?.language).toBe("en");
    });

    it("sends bounded context, oldest first, and leaves failed questions out", async () => {
        const { auth } = await signUp(app);
        const chatId = await newChat(auth);
        await send(auth, chatId, { content: "q1", language: "en" });
        await send(auth, chatId, { content: "q2 #fail", language: "en" });
        await send(auth, chatId, { content: "q3", language: "en" });
        await send(auth, chatId, { content: "q4", language: "en" });

        expect(rag.queries[0]?.conversationContext).toEqual([]);
        const last = rag.queries.at(-1)!;
        expect(last.question).toBe("q4");
        // Max 4: [a1, q3, a3] would be 3 — full history is q1,a1,q3,a3 → exactly 4, no failed q2.
        expect(last.conversationContext.map((m) => m.role)).toEqual([
            "user",
            "assistant",
            "user",
            "assistant",
        ]);
        expect(last.conversationContext[0]).toEqual({
            role: "user",
            content: "q1",
        });
        expect(
            last.conversationContext.some((m) => m.content.includes("#fail")),
        ).toBe(false);

        await send(auth, chatId, { content: "q5", language: "en" });
        const bounded = rag.queries.at(-1)!.conversationContext;
        expect(bounded).toHaveLength(4);
        expect(bounded[0]).toEqual({ role: "user", content: "q3" });
    });

    it("on RAG failure keeps the question as failed, invents no answer, and does not block the chat", async () => {
        const { auth } = await signUp(app);
        const chatId = await newChat(auth);
        const res = await send(auth, chatId, {
            content: "Ibuprofen? #fail",
            language: "en",
        });
        expect(res.status).toBe(502);
        expect(res.body.error.code).toBe("RAG_UNAVAILABLE");
        const failedId = res.body.error.details.userMessageId as string;
        expect(
            (await db.message.findUniqueOrThrow({ where: { id: failedId } }))
                .status,
        ).toBe("failed");
        expect(
            await db.message.count({ where: { chatId, role: "assistant" } }),
        ).toBe(0);

        const timeout = await send(auth, chatId, {
            content: "again #timeout",
            language: "en",
        });
        expect(timeout.status).toBe(504);
        expect(timeout.body.error.code).toBe("RAG_TIMEOUT");

        expect(
            (await send(auth, chatId, { content: "retry", language: "en" }))
                .status,
        ).toBe(201);
    });

    it("maps unexpected adapter crashes to 500 and still marks the question failed", async () => {
        const { auth } = await signUp(app);
        const chatId = await newChat(auth);
        rag.hook = () => Promise.reject(new TypeError("boom"));
        const res = await send(auth, chatId, { content: "x", language: "en" });
        expect(res.status).toBe(500);
        expect(
            await db.message.findFirstOrThrow({ where: { chatId } }),
        ).toMatchObject({ status: "failed" });
    });

    it("persists insufficient evidence so history shows it again", async () => {
        const { auth } = await signUp(app);
        const chatId = await newChat(auth);
        const res = await send(auth, chatId, {
            content: "rare drug #insufficient",
            language: "en",
        });
        expect(res.status).toBe(201);
        expect(res.body.data).toMatchObject({
            insufficientEvidence: true,
            sources: [],
        });

        const history = await request(app)
            .get(`/api/v1/chats/${chatId}/messages`)
            .set("Authorization", auth);
        expect(
            history.body.data.items.map(
                (m: { role: string; insufficientEvidence: boolean }) => [
                    m.role,
                    m.insufficientEvidence,
                ],
            ),
        ).toEqual([
            ["user", false],
            ["assistant", true],
        ]);
    });

    it("rejects a second question while the first is still pending (409)", async () => {
        const { auth } = await signUp(app);
        const chatId = await newChat(auth);
        let release!: () => void;
        let started!: () => void;
        const ragStarted = new Promise<void>((r) => (started = r));
        rag.hook = async (q) => {
            started();
            await new Promise<void>((r) => (release = r));
            return new MockRagClient().query(q);
        };

        const first = send(auth, chatId, {
            content: "slow one",
            language: "en",
        }).then((r) => r);
        await ragStarted;
        const second = await send(auth, chatId, {
            content: "impatient",
            language: "en",
        });
        expect(second.status).toBe(409);
        expect(second.body.error.code).toBe("MESSAGE_IN_PROGRESS");

        release();
        expect((await first).status).toBe(201);
    });

    it("expires an orphaned pending question instead of blocking the chat forever", async () => {
        const { auth } = await signUp(app);
        const chatId = await newChat(auth);
        const orphan = await db.message.create({
            data: {
                chatId,
                role: "user",
                content: "crashed",
                language: "en",
                status: "pending",
                createdAt: new Date(Date.now() - 10 * 60 * 1000),
            },
        });
        expect(
            (await send(auth, chatId, { content: "new", language: "en" }))
                .status,
        ).toBe(201);
        expect(
            (await db.message.findUniqueOrThrow({ where: { id: orphan.id } }))
                .status,
        ).toBe("failed");
    });

    it("returns 404 for another user's chat and validates input", async () => {
        const alice = await signUp(app, "Alice");
        const bob = await signUp(app, "Bob");
        const chatId = await newChat(alice.auth);

        expect((await send(bob.auth, chatId, { content: "hi" })).status).toBe(
            404,
        );
        expect(
            (
                await request(app)
                    .get(`/api/v1/chats/${chatId}/messages`)
                    .set("Authorization", bob.auth)
            ).status,
        ).toBe(404);
        expect(
            (
                await send(alice.auth, "00000000-0000-4000-8000-000000000000", {
                    content: "hi",
                })
            ).status,
        ).toBe(404);
        expect(await db.message.count()).toBe(0);

        expect(
            (await send(alice.auth, chatId, { content: "   " })).status,
        ).toBe(400);
        expect(
            (await send(alice.auth, chatId, { content: "x".repeat(2001) }))
                .status,
        ).toBe(400);
        expect(
            (await send(alice.auth, chatId, { content: "ok", language: "fr" }))
                .status,
        ).toBe(400);
        expect(rag.queries).toHaveLength(0);
    });

    it("pages history backwards in time with oldest-first items inside each page", async () => {
        const { auth } = await signUp(app);
        const chatId = await newChat(auth);
        const base = Date.parse("2026-01-01T00:00:00Z");
        await db.message.createMany({
            data: Array.from({ length: 5 }, (_, i) => ({
                chatId,
                role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
                content: `m${i}`,
                language: "en" as const,
                status: "completed" as const,
                createdAt: new Date(base + i * 1000),
            })),
        });

        const get = (cursor?: string) =>
            request(app)
                .get(`/api/v1/chats/${chatId}/messages`)
                .query({ limit: 2, ...(cursor ? { cursor } : {}) })
                .set("Authorization", auth);

        const p1 = await get();
        expect(
            p1.body.data.items.map((m: { content: string }) => m.content),
        ).toEqual(["m3", "m4"]);
        const p2 = await get(p1.body.data.nextCursor);
        expect(
            p2.body.data.items.map((m: { content: string }) => m.content),
        ).toEqual(["m1", "m2"]);
        const p3 = await get(p2.body.data.nextCursor);
        expect(
            p3.body.data.items.map((m: { content: string }) => m.content),
        ).toEqual(["m0"]);
        expect(p3.body.data.nextCursor).toBeNull();
    });
});

describe("MockRagClient", () => {
    it("throws AppErrors for the magic failure words", async () => {
        const mock = new MockRagClient();
        const q = (question: string) =>
            mock.query({ question, language: "en", conversationContext: [] });
        await expect(q("#fail")).rejects.toBeInstanceOf(AppError);
        await expect(q("#timeout")).rejects.toMatchObject({
            code: "RAG_TIMEOUT",
        });
    });
});
