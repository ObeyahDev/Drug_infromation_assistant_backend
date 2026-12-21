import type { User } from "../../generated/prisma/client.js";

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  avatarUrl: string | null;
  preferredLanguage: "ar" | "en";
  role: "user" | "admin";
  hasPassword: boolean;
  createdAt: string;
}

/** The only shape a user ever leaves the API in; password_hash is never included. */
export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    avatarUrl: user.avatarUrl,
    preferredLanguage: user.preferredLanguage,
    role: user.role,
    hasPassword: user.passwordHash !== null,
    createdAt: user.createdAt.toISOString(),
  };
}
