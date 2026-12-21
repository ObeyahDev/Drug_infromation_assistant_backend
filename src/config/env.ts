import { z } from "zod";

const booleanString = z.enum(["true", "false"]).transform((v) => v === "true");

const commaList = z.string().transform((v) =>
    v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
);

/** `FOO=` in a .env file means "not set". */
function optionalString<T extends z.ZodType<string>>(schema: T) {
    return z.preprocess((v) => (v === "" ? undefined : v), schema.optional());
}

// Add each new variable here (and in .env.example) in the phase that needs it.
const envSchema = z
    .object({
        NODE_ENV: z
            .enum(["development", "test", "production"])
            .default("development"),
        PORT: z.coerce.number().int().min(1).max(65535).default(4000),
        DATABASE_URL: z
            .string()
            .regex(
                /^postgres(ql)?:\/\//,
                "must be a postgresql:// connection string",
            ),

        // Auth (reference guide, sections 3 and 6.3)
        JWT_SECRET: z.string().min(32, "must be at least 32 characters"),
        ACCESS_TOKEN_TTL_SECONDS: z.coerce
            .number()
            .int()
            .positive()
            .default(15 * 60),
        REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
        COOKIE_SECURE: booleanString.default(true),

        // Google sign-in (Web OAuth client ID). Optional: /auth/google answers 503 until it is set.
        GOOGLE_CLIENT_ID: optionalString(
            z
                .string()
                .regex(
                    /\.apps\.googleusercontent\.com$/,
                    "must end with .apps.googleusercontent.com",
                ),
        ),

        // Gemini Vision OCR (optional: /ocr answers 503 until GEMINI_API_KEY is set).
        GEMINI_API_KEY: optionalString(z.string().min(1)),
        GEMINI_MODEL: optionalString(z.string().min(1)).default("gemini-2.5-flash"),
        GEMINI_FALLBACK_MODEL: optionalString(z.string().min(1)),

        // RAG service (reference guide, section 7). "mock" until the RAG contract is confirmed.
        RAG_MODE: z.enum(["mock", "http"]).default("mock"),
        RAG_BASE_URL: optionalString(z.url({ protocol: /^https?$/ })),
        // Auth scheme is still pending with the RAG team; sent as a Bearer token when set.
        RAG_API_KEY: optionalString(z.string().min(1)),
        RAG_TIMEOUT_MS: z.coerce
            .number()
            .int()
            .min(1000)
            .max(120_000)
            .default(30_000),
        RAG_CONTEXT_MAX_MESSAGES: z.coerce
            .number()
            .int()
            .min(0)
            .max(50)
            .default(10),
        MESSAGE_MAX_CHARS: z.coerce
            .number()
            .int()
            .min(1)
            .max(20_000)
            .default(2000),

        // Browser origins allowed to call the API (CORS + Origin check on cookie routes).
        CORS_ORIGINS: commaList.default(["http://localhost:5173"]),

        // Operations
        // Number of reverse proxies in front of the API (0 = direct). Needed for correct client IPs.
        TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
        RATE_LIMIT_AUTH_PER_15MIN: z.coerce
            .number()
            .int()
            .positive()
            .default(20),
        RATE_LIMIT_MESSAGES_PER_MIN: z.coerce
            .number()
            .int()
            .positive()
            .default(20),
        LOG_REQUESTS: booleanString.default(true),
    })
    .superRefine((env, ctx) => {
        if (env.NODE_ENV === "production" && !env.COOKIE_SECURE) {
            ctx.addIssue({
                code: "custom",
                path: ["COOKIE_SECURE"],
                message: "must be true in production",
            });
        }
        if (
            env.NODE_ENV === "production" &&
            env.CORS_ORIGINS.some((o) => !o.startsWith("https://"))
        ) {
            ctx.addIssue({
                code: "custom",
                path: ["CORS_ORIGINS"],
                message: "must all be https:// in production",
            });
        }
        if (env.RAG_MODE === "http" && !env.RAG_BASE_URL) {
            ctx.addIssue({
                code: "custom",
                path: ["RAG_BASE_URL"],
                message: "is required when RAG_MODE=http",
            });
        }
    });

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
    constructor(public readonly problems: string[]) {
        super(
            `Invalid environment configuration:\n  - ${problems.join("\n  - ")}`,
        );
        this.name = "EnvValidationError";
    }
}

/** Parse and validate environment variables. Never include values in errors (they may be secrets). */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
    const result = envSchema.safeParse(source);
    if (!result.success) {
        throw new EnvValidationError(
            result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
        );
    }
    return result.data;
}
