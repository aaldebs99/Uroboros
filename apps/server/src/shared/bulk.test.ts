import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { TestDb } from "../../test/testDb.ts";
import { ApiError } from "../api/errors.ts";
import { everyRow, inOneTransaction, onceEach } from "./bulk.ts";

let t: TestDb;
beforeAll(async () => {
  t = await TestDb.create();
});
afterAll(async () => {
  await t.close();
});

const names = async (ids: string[]) =>
  (await t.db.selectFrom("users").select("display_name").where("id", "in", ids).execute())
    .map((r) => r.display_name)
    .sort();

describe("inOneTransaction", () => {
  it("rolls back every item's write when a later one throws, and runs `after` only once all commit", async () => {
    const [a, b] = [
      await signedIn(t.db, { username: "bulk-a" }),
      await signedIn(t.db, { username: "bulk-b" }),
    ];
    const ids = [a.userId, b.userId];
    let after: string[] | null = null;
    const rename = (to: string, failOn?: string) =>
      inOneTransaction(
        t.db,
        ids,
        async (tx, id) => {
          if (id === failOn) throw new ApiError("bad_request", "no");
          await tx
            .updateTable("users")
            .set({ display_name: `${to}-${id}` })
            .where("id", "=", id)
            .execute();
          return id;
        },
        (done) => {
          after = [...done];
          return Promise.resolve();
        },
      );
    await expect(rename("x", b.userId)).rejects.toThrow("no");
    expect(after).toBeNull();
    expect(await names(ids)).not.toContain(`x-${a.userId}`);
    expect(await rename("y")).toEqual(ids);
    expect(after).toEqual(ids);
    expect(await names(ids)).toEqual([`y-${a.userId}`, `y-${b.userId}`].sort());
  });
});

describe("everyRow", () => {
  const rows = [{ id: "b" }, { id: "a" }];

  it("gives each id's row in the order asked", () => {
    expect(everyRow(["a", "b"], rows, "subscription")).toEqual([{ id: "a" }, { id: "b" }]);
  });

  it("refuses the whole request when any id has no row of the caller's", () => {
    expect(() => everyRow(["a", "c"], rows, "subscription")).toThrow(
      new ApiError("not_found", "no such subscription"),
    );
  });
});

describe("onceEach", () => {
  it("runs each distinct check once, and every failure again", async () => {
    const once = onceEach();
    let runs = 0;
    const check = () => {
      runs++;
      return Promise.resolve();
    };
    await once("p:1", check);
    await once("p:1", check);
    await once("p:2", check);
    expect(runs).toBe(2);
    const bad = () => Promise.reject(new ApiError("bad_request", "bad"));
    await expect(once("r:(", bad)).rejects.toThrow("bad");
    await expect(once("r:(", bad)).rejects.toThrow("bad");
  });
});
