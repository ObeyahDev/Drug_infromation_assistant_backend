import { z } from "zod";
import { AppError } from "./errors.js";

export const MAX_PAGE_SIZE = 50;

export const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
  cursor: z.string().max(200).optional(),
});

export interface Cursor {
  at: Date;
  id: string;
}

/** Opaque keyset cursor: (timestamp, id) so rows sharing a timestamp are never skipped or repeated. */
export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(
    `${cursor.at.toISOString()}|${cursor.id}`,
    "utf8",
  ).toString("base64url");
}

export function decodeCursor(raw: string | undefined): Cursor | undefined {
  if (raw === undefined) return undefined;
  const [iso, id, ...rest] = Buffer.from(raw, "base64url")
    .toString("utf8")
    .split("|");
  const at = new Date(iso ?? "");
  if (
    rest.length > 0 ||
    !id ||
    !z.uuid().safeParse(id).success ||
    Number.isNaN(at.getTime())
  ) {
    throw new AppError("VALIDATION_ERROR", "Invalid cursor", [
      { path: "cursor", message: "Invalid cursor" },
    ]);
  }
  return { at, id };
}

/** Takes `limit + 1` rows and turns them into a page. */
export function toPage<T>(
  rows: T[],
  limit: number,
  cursorOf: (row: T) => Cursor,
) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(cursorOf(last)) : null,
  };
}

/** Route ids that are not UUIDs can never exist, so they are simply "not found". */
export function parseId(raw: unknown, what = "Resource"): string {
  const result = z.uuid().safeParse(raw);
  if (!result.success) throw new AppError("NOT_FOUND", `${what} not found`);
  return result.data;
}
