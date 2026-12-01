import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeApi } from "@/test/fakeApi";

import { LOOK_EVERY_MS, useLookAtChannels } from "./useLookAtChannels";

/** A page showing saved channels asks for those never checked to be checked (docs/streams.md#channels). */

const REFRESH = "POST /api/stream-channels/refresh";
const refreshes = (calls: { method: string; path: string }[]) =>
  calls.filter((c) => `${c.method} ${c.path}` === REFRESH).length;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useLookAtChannels", () => {
  it("asks as the page opens, then every 5 minutes while it is visible", async () => {
    vi.useFakeTimers();
    const calls = fakeApi({ [REFRESH]: () => new Response(null, { status: 202 }) });
    const { unmount } = renderHook(() => {
      useLookAtChannels(true);
    });
    expect(refreshes(calls)).toBe(1);
    await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS);
    expect(refreshes(calls)).toBe(2);
    unmount();
    await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS);
    expect(refreshes(calls)).toBe(2);
  });

  it("asks nothing while the tab is hidden, nor while not enabled", async () => {
    vi.useFakeTimers();
    const calls = fakeApi({ [REFRESH]: () => new Response(null, { status: 202 }) });
    renderHook(() => {
      useLookAtChannels(false);
    });
    expect(refreshes(calls)).toBe(0);
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    renderHook(() => {
      useLookAtChannels(true);
    });
    await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS);
    expect(refreshes(calls)).toBe(0);
    hidden.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(refreshes(calls)).toBe(1);
  });
});
