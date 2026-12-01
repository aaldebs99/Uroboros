import { describe, expect, it } from "vitest";

import {
  bulkPatches,
  isDirty,
  isMixed,
  overlay,
  startBulk,
  withReset,
  withValue,
  type BulkSpec,
} from "./bulkForm";

/** A made-up form: a name, a flag, and a pair edited together, plus a field no unit owns. */
interface Values {
  name: string;
  on: boolean;
  from: string;
  to: string;
  own: string;
}
interface Item {
  id: string;
  kind: "x" | "y";
  values: Values;
}
type Unit = "name" | "on" | "range";

const spec: BulkSpec<Values, Unit, Item> = {
  units: { name: { keys: ["name"] }, on: { keys: ["on"] }, range: { keys: ["from", "to"] } },
  valuesOf: (i) => i.values,
  // The flag means something to kind y alone.
  applies: (unit, i) => unit !== "on" || i.kind === "y",
};

const items: Item[] = [
  { id: "1", kind: "x", values: { name: "same", on: false, from: "a", to: "b", own: "one" } },
  { id: "2", kind: "y", values: { name: "same", on: true, from: "a", to: "c", own: "two" } },
];

/** What changed between two values, as a patch. */
const diff = (next: Values, own: Values) =>
  Object.fromEntries(
    (Object.keys(next) as (keyof Values)[])
      .filter((k) => next[k] !== own[k])
      .map((k) => [k, next[k]]),
  );

describe("bulk form", () => {
  it("shows what the items share, and which units they differ on", () => {
    const s = startBulk(items, spec);
    expect(s.shown.name).toBe("same");
    expect(isMixed(s, "name")).toBe(false);
    expect(isMixed(s, "range")).toBe(true);
    // Only item 2 takes the flag, so it is its value, not mixed.
    expect(isMixed(s, "on")).toBe(false);
    expect(s.shown.on).toBe(true);
    expect(s.applicable.has("on")).toBe(true);
  });

  it("marks a changed unit, and unmarks a shared one set back to its value", () => {
    let s = withValue(startBulk(items, spec), spec, "name", "renamed");
    expect(isDirty(s, spec, "name")).toBe(true);
    s = withValue(s, spec, "name", "same");
    expect(isDirty(s, spec, "name")).toBe(false);
  });

  it("keeps a mixed unit marked once touched, until it is reset", () => {
    let s = withValue(startBulk(items, spec), spec, "to", "z");
    expect(isMixed(s, "range")).toBe(false);
    expect(isDirty(s, spec, "range")).toBe(true);
    s = withReset(s, spec, "range");
    expect(isDirty(s, spec, "range")).toBe(false);
    expect(isMixed(s, "range")).toBe(true);
  });

  it("lays only the changed units over each item, and only where they apply", () => {
    let s = startBulk(items, spec);
    s = withValue(s, spec, "on", false);
    s = withValue(s, spec, "name", "renamed");
    const [one, two] = items as [Item, Item];
    expect(overlay(s, spec, one).next).toEqual({ ...one.values, name: "renamed" });
    expect(overlay(s, spec, two).next).toEqual({ ...two.values, name: "renamed", on: false });
  });

  it("lays a unit's every key together, the item's other units its own", () => {
    const s = withValue(startBulk(items, spec), spec, "to", "z");
    // The range was mixed, so touching it sets both its keys from what is shown.
    expect(bulkPatches(items, s, spec, diff, (i) => i.id)).toEqual([
      { id: "1", patch: { to: "z" } },
      { id: "2", patch: { to: "z" } },
    ]);
  });

  it("leaves out an item its changes leave as it was", () => {
    const s = withValue(startBulk(items, spec), spec, "on", true);
    // Item 2 is on already, and item 1 doesn't take the flag: nothing to send.
    expect(bulkPatches(items, s, spec, diff, (i) => i.id)).toEqual([]);
  });
});
