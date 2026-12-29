import { afterEach, expect, it, vi } from "vitest";

import { deviceId, leavePlaying, leftPlaying } from "./device";

afterEach(() => {
  localStorage.clear();
});

it("keeps one id for this browser", () => {
  const id = deviceId();
  expect(id).toMatch(/^[0-9a-f]{32}$/);
  expect(deviceId()).toBe(id);
});

it("remembers what this browser left paused", () => {
  expect(leftPlaying()).toBeNull();
  leavePlaying("claim");
  expect(leftPlaying()).toBe("claim");
});

it("goes without storage: one id for the page's life", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  expect(deviceId()).toBe(deviceId());
  expect(leftPlaying()).toBeNull();
});
