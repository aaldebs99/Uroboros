import { ApiError } from "../api/errors.ts";

export interface Cursor {
  /** The last row's sort key, as text (a date is ISO). */
  key: string | number | null;
  id: string;
  /** The page's search looked in the pictures, which its points (the key) count: so must the next. */
  pictures?: boolean;
}

export function encodeCursor(c: Cursor): string {
  // Only when they did: the release before reads the two alone.
  const parts = c.pictures === true ? [c.key, c.id, true] : [c.key, c.id];
  return Buffer.from(JSON.stringify(parts)).toString("base64url");
}

/** Throws `bad_request` for anything that is not a cursor this server made. */
export function decodeCursor(raw: string): Cursor {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (Array.isArray(parsed) && (parsed.length === 2 || parsed.length === 3)) {
      const [key, id, pictures = false] = parsed as unknown[];
      const okKey = key === null || typeof key === "string" || typeof key === "number";
      if (
        okKey &&
        typeof pictures === "boolean" &&
        typeof id === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
      )
        return { key, id, pictures };
    }
  } catch {
    // reported below
  }
  throw new ApiError("bad_request", "not a valid cursor");
}
