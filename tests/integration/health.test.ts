import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { createPrisma } from "../../src/lib/prisma.js";
import { useTestApp } from "../helpers/app.js";

describe("health and fallbacks", () => {
    const { app, env } = useTestApp();

    it("GET /api/v1/health reports ok with a reachable database", async () => {
        const res = await request(app).get("/api/v1/health");
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            success: true,
            data: { status: "ok", database: "ok" },
        });
    });

    it("GET /api/v1/health returns 503 when the database is unreachable", async () => {
        const deadDb = createPrisma(
            "postgresql://nobody:nothing@127.0.0.1:1/none",
        );
        const res = await request(createApp({ env, db: deadDb })).get(
            "/api/v1/health",
        );
        expect(res.status).toBe(503);
        expect(res.body.data).toMatchObject({
            status: "degraded",
            database: "unavailable",
        });
        await deadDb.$disconnect();
    });

    it("unknown route returns standard NOT_FOUND error", async () => {
        const res = await request(app).get("/api/v1/does-not-exist");
        expect(res.status).toBe(404);
        expect(res.body).toEqual({
            success: false,
            error: {
                code: "NOT_FOUND",
                message: "Route not found",
                details: null,
            },
        });
    });

    it("malformed JSON returns VALIDATION_ERROR", async () => {
        const res = await request(app)
            .post("/api/v1/health")
            .set("Content-Type", "application/json")
            .send("{bad");
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });
});
