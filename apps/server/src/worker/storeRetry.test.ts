import { afterEach, describe, expect, it, vi } from "vitest";
import { passingStoreError, retryStore } from "./storeRetry.ts";

/** A pull's writes ride out a store that can't be reached for a while (docs/streams.md). */

const refused = () =>
  Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:9000"), { code: "ECONNREFUSED" });
const answered = (status: number, name: string) =>
  Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });

afterEach(() => {
  vi.useRealTimers();
});

describe("passingStoreError", () => {
  it("takes a store that can't be reached, or is overloaded, as passing", () => {
    expect(passingStoreError(refused())).toBe(true);
    for (const code of ["ECONNRESET", "ETIMEDOUT", "EPIPE", "EAI_AGAIN", "EHOSTUNREACH"]) {
      expect(passingStoreError(Object.assign(new Error(code), { code }))).toBe(true);
    }
    expect(passingStoreError(answered(503, "SlowDown"))).toBe(true);
    expect(passingStoreError(answered(500, "InternalError"))).toBe(true);
    expect(passingStoreError(answered(429, "TooManyRequests"))).toBe(true);
    // Node tries each address in turn: every one refused.
    expect(passingStoreError(new AggregateError([refused(), refused()]))).toBe(true);
    expect(passingStoreError(new Error("upload failed", { cause: refused() }))).toBe(true);
  });

  it("takes a store that refuses the write itself as final", () => {
    expect(passingStoreError(answered(403, "AccessDenied"))).toBe(false);
    expect(passingStoreError(answered(404, "NoSuchBucket"))).toBe(false);
    expect(passingStoreError(new Error("something else"))).toBe(false);
  });
});

describe("retryStore", () => {
  it("writes again after a passing failure, waiting twice as long each time", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const write = () => (++calls < 4 ? Promise.reject(refused()) : Promise.resolve("stored"));
    const waits: number[] = [];
    const done = retryStore(write, {
      forMs: 60_000,
      firstWaitMs: 500,
      onRetry: (_err, waitMs) => waits.push(waitMs),
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(done).resolves.toBe("stored");
    expect(waits).toEqual([500, 1000, 2000]);
  });

  it("gives up once its while is over, with the store's last error", async () => {
    vi.useFakeTimers();
    const write = vi.fn(() => Promise.reject(refused()));
    const done = retryStore(write, { forMs: 10_000, firstWaitMs: 500 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await done).toMatchObject({ code: "ECONNREFUSED" });
    // At 0, 0.5, 1.5, 3.5 and 7.5 s: the next wait, 8 s, would end past the 10 s.
    expect(write).toHaveBeenCalledTimes(5);
  });

  it("waits no longer than 8 s between writes", async () => {
    vi.useFakeTimers();
    const waits: number[] = [];
    const done = retryStore(() => Promise.reject(refused()), {
      forMs: 60_000,
      firstWaitMs: 500,
      onRetry: (_err, waitMs) => waits.push(waitMs),
    }).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(70_000);
    await done;
    expect(waits).toEqual([500, 1000, 2000, 4000, 8000, 8000, 8000, 8000, 8000, 8000]);
  });

  it("throws at once, writing once, when the store refuses the write itself", async () => {
    const write = vi.fn(() => Promise.reject(answered(403, "AccessDenied")));
    await expect(retryStore(write, { forMs: 60_000, firstWaitMs: 500 })).rejects.toMatchObject({
      name: "AccessDenied",
    });
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("stops waiting when it is stopped (the replica shuts down), with the store's error", async () => {
    vi.useFakeTimers();
    const stop = new AbortController();
    const write = vi.fn(() => Promise.reject(refused()));
    const done = retryStore(write, {
      forMs: 60_000,
      firstWaitMs: 500,
      signal: stop.signal,
    }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(600);
    stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(await done).toMatchObject({ code: "ECONNREFUSED" });
    expect(write).toHaveBeenCalledTimes(2);
  });
});
