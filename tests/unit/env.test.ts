import { describe, expect, it } from "vitest";
import { EnvValidationError, parseEnv } from "../../src/config/env.js";

const base = {
    DATABASE_URL: "postgresql://u:p@localhost:5432/db",
    JWT_SECRET: "x".repeat(32),
};

describe("parseEnv", () => {
    it("applies defaults", () => {
        expect(parseEnv(base)).toMatchObject({
            NODE_ENV: "development",
            PORT: 4000,
        });
    });

    it("coerces PORT from string", () => {
        expect(
            parseEnv({
                ...base,
                PORT: "5050",
                NODE_ENV: "production",
                CORS_ORIGINS: "https://app.example",
            }),
        ).toMatchObject({
            NODE_ENV: "production",
            PORT: 5050,
        });
    });

    it.each([["abc"], ["0"], ["70000"], ["3.5"]])(
        "rejects invalid PORT %s",
        (port) => {
            expect(() => parseEnv({ ...base, PORT: port })).toThrow(
                EnvValidationError,
            );
        },
    );

    it("requires a postgresql DATABASE_URL", () => {
        expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
        expect(() => parseEnv({ DATABASE_URL: "mysql://x" })).toThrow(
            /DATABASE_URL/,
        );
    });

    it("requires a long JWT_SECRET and parses auth settings", () => {
        expect(() => parseEnv({ ...base, JWT_SECRET: "short" })).toThrow(
            /JWT_SECRET/,
        );
        const env = parseEnv({
            ...base,
            COOKIE_SECURE: "false",
            CORS_ORIGINS: "http://a.test, http://b.test",
        });
        expect(env).toMatchObject({
            ACCESS_TOKEN_TTL_SECONDS: 900,
            REFRESH_TOKEN_TTL_DAYS: 30,
            COOKIE_SECURE: false,
            CORS_ORIGINS: ["http://a.test", "http://b.test"],
        });
        expect(parseEnv(base).COOKIE_SECURE).toBe(true);
    });

    it("treats an empty GOOGLE_CLIENT_ID as unset and validates its format", () => {
        expect(
            parseEnv({ ...base, GOOGLE_CLIENT_ID: "" }).GOOGLE_CLIENT_ID,
        ).toBeUndefined();
        expect(
            parseEnv({
                ...base,
                GOOGLE_CLIENT_ID: "x.apps.googleusercontent.com",
            }).GOOGLE_CLIENT_ID,
        ).toBe("x.apps.googleusercontent.com");
        expect(() =>
            parseEnv({ ...base, GOOGLE_CLIENT_ID: "not-a-client-id" }),
        ).toThrow(/GOOGLE_CLIENT_ID/);
    });

    it("requires RAG_BASE_URL only when RAG_MODE=http", () => {
        expect(parseEnv(base).RAG_MODE).toBe("mock");
        expect(() => parseEnv({ ...base, RAG_MODE: "http" })).toThrow(
            /RAG_BASE_URL: is required when RAG_MODE=http/,
        );
        expect(() =>
            parseEnv({ ...base, RAG_MODE: "http", RAG_BASE_URL: "ftp://rag" }),
        ).toThrow(/RAG_BASE_URL/);
        expect(
            parseEnv({
                ...base,
                RAG_MODE: "http",
                RAG_BASE_URL: "http://rag.internal:8000",
                RAG_API_KEY: "",
            }),
        ).toMatchObject({
            RAG_BASE_URL: "http://rag.internal:8000",
            RAG_API_KEY: undefined,
            RAG_TIMEOUT_MS: 30_000,
        });
    });

    it("enforces secure cookies and https origins in production", () => {
        const prod = {
            ...base,
            NODE_ENV: "production",
            CORS_ORIGINS: "https://app.example",
        };
        expect(parseEnv(prod).COOKIE_SECURE).toBe(true);
        expect(() => parseEnv({ ...prod, COOKIE_SECURE: "false" })).toThrow(
            /COOKIE_SECURE: must be true in production/,
        );
        expect(() =>
            parseEnv({ ...prod, CORS_ORIGINS: "http://app.example" }),
        ).toThrow(/CORS_ORIGINS/);
    });

    it("names the variable without echoing its value", () => {
        try {
            parseEnv({ ...base, NODE_ENV: "super-secret-value" });
            expect.unreachable();
        } catch (error) {
            expect(error).toBeInstanceOf(EnvValidationError);
            expect((error as Error).message).toContain("NODE_ENV");
            expect((error as Error).message).not.toContain(
                "super-secret-value",
            );
        }
    });
});
