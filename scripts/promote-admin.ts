/**
 * Safely promote an existing user to `admin` by email.
 * Usage: npm run admin:promote -- user@example.com
 *
 * No account is ever promoted automatically by email in application code.
 */
import { existsSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";

if (existsSync(".env")) process.loadEnvFile(".env");

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error("Usage: npm run admin:promote -- <user-email>");
  process.exit(1);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
try {
  const user = await db.user.findUnique({ where: { email } });
  if (!user) {
    console.error(`No user found with email: ${email}`);
    process.exit(1);
  }
  const updated = await db.user.update({
    where: { id: user.id },
    data: { role: "admin" },
    select: { id: true, email: true, role: true },
  });
  console.log(`Promoted user to admin: ${updated.email} (${updated.id})`);
} finally {
  await db.$disconnect();
}
