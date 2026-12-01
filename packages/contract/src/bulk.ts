import { z } from "@hono/zod-openapi";

/**
 * Acting on many of one kind at once (docs/automation.md#editing-several-at-once): a list's
 * selection, edited or removed all or nothing. The most one request takes.
 */
export const BULK_MAX = 100;

const distinct = (ids: readonly string[]) => new Set(ids).size === ids.length;
const ONCE = { message: "an id appears more than once" };

/** `{ ids }`: 1 to `max` distinct ids, for an action that takes nothing else (remove, check). */
export function idsBody(name: string, max = BULK_MAX) {
  return z.object({ ids: z.array(z.uuid()).min(1).max(max).refine(distinct, ONCE) }).openapi(name);
}

/**
 * `{ items: [{ id, patch }] }`: each item's own patch, every id once. A selection's edit sends each
 * item what it needs to become what was asked, its other settings its own.
 */
export function patchesBody<P extends z.ZodType>(name: string, patch: P, max = BULK_MAX) {
  return z
    .object({
      items: z
        .array(z.object({ id: z.uuid(), patch }))
        .min(1)
        .max(max)
        .refine((items) => distinct(items.map((i) => i.id)), ONCE),
    })
    .openapi(name);
}
