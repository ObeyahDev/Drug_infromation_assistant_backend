// Starts a throwaway PostgreSQL (embedded-postgres, no system install needed),
// applies the real Prisma migrations, and hands the URL to tests via inject().
import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import type { TestProject } from "vitest/node";

declare module "vitest" {
    export interface ProvidedContext {
        databaseUrl: string;
    }
}

const CACHE_DIR = path.resolve("node_modules/.cache/test-postgres");

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const srv = createServer();
        srv.once("error", reject);
        srv.listen(0, "127.0.0.1", () => {
            const address = srv.address();
            srv.close(() =>
                typeof address === "object" && address
                    ? resolve(address.port)
                    : reject(new Error("no port")),
            );
        });
    });
}

/** pg_ctl from the embedded-postgres platform package (e.g. @embedded-postgres/windows-x64). */
function pgCtlPath(): string | undefined {
    const platform = { win32: "windows", darwin: "darwin", linux: "linux" }[
        process.platform as string
    ];
    if (!platform) return undefined;
    try {
        // The package does not export package.json; its main entry is <pkg>/dist/index.js.
        const entry = createRequire(import.meta.url).resolve(
            `@embedded-postgres/${platform}-${process.arch}`,
        );
        const bin = path.join(
            path.dirname(entry),
            "..",
            "native",
            "bin",
            process.platform === "win32" ? "pg_ctl.exe" : "pg_ctl",
        );
        return existsSync(bin) ? bin : undefined;
    } catch {
        return undefined;
    }
}

export default async function setup(project: TestProject) {
    // A fresh dir per run. Old runs' dirs are removed best-effort: on Windows their files can stay
    // locked for a while, and Postgres keys its shared memory on the data dir path.
    mkdirSync(CACHE_DIR, { recursive: true });
    for (const old of readdirSync(CACHE_DIR)) {
        try {
            rmSync(path.join(CACHE_DIR, old), { recursive: true, force: true });
        } catch {
            // still locked; try again next run
        }
    }
    const dir = path.join(CACHE_DIR, `run-${process.pid}-${Date.now()}`);

    const port = await freePort();
    const pg = new EmbeddedPostgres({
        databaseDir: dir,
        user: "postgres",
        password: "postgres",
        port,
        // We clean up ourselves; the library's own cleanup hits EBUSY on Windows.
        persistent: true,
        // Without this, Windows picks WIN1252 and Arabic text cannot be stored.
        initdbFlags: ["--encoding=UTF8", "--locale=C"],
        onLog: () => {},
        onError: () => {},
    });

    await pg.initialise();
    await pg.start();

    // Graceful shutdown. embedded-postgres stops by killing the postmaster, which on Windows
    // leaves worker processes running; `pg_ctl stop -m fast` shuts the whole cluster down.
    const stop = async () => {
        const pgCtl = pgCtlPath();
        if (pgCtl) {
            try {
                execFileSync(
                    pgCtl,
                    ["stop", "-D", dir, "-m", "fast", "-w", "-t", "30"],
                    { stdio: "pipe" },
                );
                return;
            } catch {
                // fall through to the library's stop
            }
        }
        await pg.stop();
    };

    try {
        await pg.createDatabase("dia_test");
        const url = `postgresql://postgres:postgres@127.0.0.1:${port}/dia_test`;
        const env = { ...process.env, DATABASE_URL: url };
        execSync("npx prisma migrate deploy", { env, stdio: "pipe" });

        // Fail fast if schema.prisma changed without a matching migration.
        try {
            execSync(
                "npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code",
                { env, stdio: "pipe" },
            );
        } catch (error) {
            const out = String((error as { stdout?: Buffer }).stdout ?? "");
            throw new Error(
                `Migrations are out of sync with prisma/schema.prisma. Create a migration.\n${out}`,
            );
        }

        project.provide("databaseUrl", url);
    } catch (error) {
        await stop();
        throw error;
    }

    return stop;
}
