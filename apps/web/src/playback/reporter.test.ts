import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PLACE_EVERY_MS, PlayingReporter, type ReporterApi } from "./reporter";

const VIDEO = { kind: "item", entryId: "a" } as const;
const at = (position: number, duration: number | null = 100) => ({ position, duration });
const settle = () => vi.advanceTimersByTimeAsync(0);

function setup() {
  let n = 0;
  const api = {
    claim: vi.fn<ReporterApi["claim"]>(() => Promise.resolve(`claim-${String(++n)}`)),
    place: vi.fn<ReporterApi["place"]>(() => Promise.resolve()),
    clear: vi.fn<ReporterApi["clear"]>(() => Promise.resolve()),
    left: vi.fn<ReporterApi["left"]>(),
    deviceId: () => "device",
  };
  return { api, reporter: new PlayingReporter(api) };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("PlayingReporter", () => {
  it("claims once as playback starts, and again as it goes on after a pause", async () => {
    const { api, reporter } = setup();
    reporter.start(VIDEO, at(5));
    reporter.start(VIDEO, at(5));
    await settle();
    expect(api.claim).toHaveBeenCalledExactlyOnceWith({
      deviceId: "device",
      source: VIDEO,
      ...at(5),
    });
    reporter.pause(at(8));
    reporter.start(VIDEO, at(8));
    expect(api.claim).toHaveBeenCalledTimes(2);
  });

  it("saves the place every 10 s at most, and at once on a pause", async () => {
    const { api, reporter } = setup();
    reporter.start(VIDEO, at(0));
    await settle();
    reporter.time(at(5));
    expect(api.place).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(PLACE_EVERY_MS);
    reporter.time(at(10));
    reporter.time(at(10.2));
    expect(api.place).toHaveBeenCalledExactlyOnceWith("claim-1", { ...at(10), paused: false });
    reporter.pause(at(11));
    expect(api.place).toHaveBeenLastCalledWith("claim-1", { ...at(11), paused: true });
  });

  it("stops saving once another device's playback has started since", async () => {
    const { api, reporter } = setup();
    reporter.start(VIDEO, at(0));
    await settle();
    api.place.mockRejectedValueOnce({ status: 404 });
    reporter.pause(at(3));
    await settle();
    reporter.pause(at(4));
    reporter.clear();
    expect(api.place).toHaveBeenCalledOnce();
    expect(api.clear).not.toHaveBeenCalled();
  });

  it("goes on after a report that failed on the way", async () => {
    const { api, reporter } = setup();
    reporter.start(VIDEO, at(0));
    await settle();
    api.place.mockRejectedValueOnce(new TypeError("offline"));
    reporter.pause(at(3));
    await settle();
    reporter.pause(at(4));
    expect(api.place).toHaveBeenCalledTimes(2);
  });

  it("leaves its last place for other devices, and isn't offered it here", async () => {
    const { api, reporter } = setup();
    reporter.start(VIDEO, at(0));
    await settle();
    reporter.pause(at(30));
    reporter.leave();
    expect(api.left).toHaveBeenCalledWith("claim-1");
    expect(api.place).toHaveBeenLastCalledWith("claim-1", { ...at(30), paused: true });
    expect(api.clear).not.toHaveBeenCalled();
  });

  it("clears one left past 90%, which counts as watched", async () => {
    const { api, reporter } = setup();
    reporter.start(VIDEO, at(0));
    await settle();
    reporter.pause(at(91));
    reporter.leave();
    expect(api.clear).toHaveBeenCalledWith("claim-1");
    expect(api.left).not.toHaveBeenCalled();
  });

  it("clears one closed before its claim came", async () => {
    const { api, reporter } = setup();
    reporter.start(VIDEO, at(0));
    reporter.clear();
    expect(api.clear).not.toHaveBeenCalled();
    await settle();
    expect(api.clear).toHaveBeenCalledWith("claim-1");
  });

  it("says where it is as the page goes", async () => {
    const { api, reporter } = setup();
    reporter.start(VIDEO, at(0));
    await settle();
    reporter.time(at(7));
    reporter.flush();
    expect(api.place).toHaveBeenCalledWith("claim-1", { ...at(7), paused: false });
  });

  it("tells nothing with the mini player off", () => {
    const { api, reporter } = setup();
    reporter.enabled = false;
    reporter.start(VIDEO, at(0));
    reporter.pause(at(1));
    expect(api.claim).not.toHaveBeenCalled();
  });
});
