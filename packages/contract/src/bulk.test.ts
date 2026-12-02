import { describe, expect, it } from "vitest";
import { BULK_MAX, SubscriptionBulkEditBody, SubscriptionIdsBody } from "./index.ts";

const id = (n: number) => `0190a3f2-7c1e-7000-8000-${String(n).padStart(12, "0")}`;

describe("bulk bodies", () => {
  it("take up to the most ids at once, each once", () => {
    const ids = Array.from({ length: BULK_MAX }, (_, i) => id(i));
    expect(SubscriptionIdsBody.parse({ ids })).toEqual({ ids });
    expect(SubscriptionIdsBody.safeParse({ ids: [] }).success).toBe(false);
    expect(SubscriptionIdsBody.safeParse({ ids: [...ids, id(BULK_MAX)] }).success).toBe(false);
    expect(SubscriptionIdsBody.safeParse({ ids: [id(1), id(1)] }).success).toBe(false);
    expect(SubscriptionIdsBody.safeParse({ ids: ["not-a-uuid"] }).success).toBe(false);
  });

  it("take each item's own patch, each item once", () => {
    const items = [
      { id: id(1), patch: { notify: false } },
      { id: id(2), patch: { enabled: true } },
    ];
    expect(SubscriptionBulkEditBody.parse({ items })).toEqual({ items });
    expect(SubscriptionBulkEditBody.safeParse({ items: [] }).success).toBe(false);
    expect(
      SubscriptionBulkEditBody.safeParse({
        items: [items[0], { ...items[1], id: id(1) }],
      }).success,
    ).toBe(false);
    const many = Array.from({ length: BULK_MAX + 1 }, (_, i) => ({
      id: id(i),
      patch: { notify: true },
    }));
    expect(SubscriptionBulkEditBody.safeParse({ items: many }).success).toBe(false);
  });

  it("refuse an item whose patch is refused on its own", () => {
    for (const patch of [
      {},
      { filters: { minDuration: 600, maxDuration: 60 } },
      { schedule: { kind: "interval", minutes: 0 } },
    ]) {
      expect(
        SubscriptionBulkEditBody.safeParse({ items: [{ id: id(1), patch }] }).success,
        JSON.stringify(patch),
      ).toBe(false);
    }
  });
});
