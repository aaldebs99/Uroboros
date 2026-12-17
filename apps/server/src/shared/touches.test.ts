import { describe, expect, it } from "vitest";
import { recordingLogger } from "../../test/apiConfig.ts";
import { createTouches } from "./touches.ts";

/** A promise and the handles that settle it. */
function deferred() {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createTouches", () => {
  it("starts a write and returns before it finishes", async () => {
    const touches = createTouches(recordingLogger().logger, "test");
    const write = deferred();
    let started = false;
    let finished = false;
    void write.promise.then(() => {
      finished = true;
    });
    touches.start("a", () => {
      started = true;
      return write.promise;
    });
    // Back here with the write started and still under way.
    expect(started).toBe(true);
    expect(finished).toBe(false);
    write.resolve();
    await touches.settled();
  });

  it("writes a key once while one is under way, and again once it settles", async () => {
    const touches = createTouches(recordingLogger().logger, "test");
    const first = deferred();
    let writes = 0;
    const write = () => {
      writes++;
      return writes === 1 ? first.promise : Promise.resolve();
    };
    touches.start("a", write);
    touches.start("a", write);
    expect(writes).toBe(1);
    touches.start("b", () => Promise.resolve());
    first.resolve();
    await touches.settled();
    touches.start("a", write);
    expect(writes).toBe(2);
    await touches.settled();
  });

  it("logs a failed write and never rejects", async () => {
    const { logger, lines } = recordingLogger();
    const touches = createTouches(logger, "last seen");
    touches.start("session:ab", () => Promise.reject(new Error("Query read timeout")));
    touches.start("session:cd", () => {
      throw new Error("thrown at once");
    });
    await touches.settled();
    const failed = lines.filter((l) => l.msg === "last seen: a background write failed");
    expect(
      Object.fromEntries(failed.map((l) => [l.key, (l.err as { message: string }).message])),
    ).toEqual({ "session:ab": "Query read timeout", "session:cd": "thrown at once" });
    expect(failed.map((l) => l.level)).toEqual([40, 40]);
    // A key whose write failed is free to write again.
    let again = false;
    touches.start("session:ab", () => {
      again = true;
      return Promise.resolve();
    });
    expect(again).toBe(true);
    await touches.settled();
  });
});
