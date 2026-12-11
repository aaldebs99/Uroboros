import { afterEach, describe, expect, it, vi } from "vitest";

import { isPaletteShortcut, keyHint, modKey, paletteHint } from "./shortcuts";

const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", { key: "k", ...init });

describe("isPaletteShortcut", () => {
  it("is Ctrl+K or ⌘K, either case", () => {
    expect(isPaletteShortcut(key({ ctrlKey: true }))).toBe(true);
    expect(isPaletteShortcut(key({ metaKey: true }))).toBe(true);
    expect(isPaletteShortcut(key({ ctrlKey: true, key: "K" }))).toBe(true);
  });

  it("is not a bare k (the player's pause), nor with Shift or Alt, nor a held key repeating", () => {
    expect(isPaletteShortcut(key({}))).toBe(false);
    expect(isPaletteShortcut(key({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isPaletteShortcut(key({ ctrlKey: true, altKey: true }))).toBe(false);
    expect(isPaletteShortcut(key({ ctrlKey: true, repeat: true }))).toBe(false);
    expect(isPaletteShortcut(key({ ctrlKey: true, key: "j" }))).toBe(false);
  });
});

describe("modKey", () => {
  it("is Ctrl or ⌘ with the letter, either case", () => {
    expect(modKey(key({ ctrlKey: true, key: "s" }), "s")).toBe(true);
    expect(modKey(key({ metaKey: true, key: "S" }), "s")).toBe(true);
    expect(modKey(key({ ctrlKey: true, key: "d" }), "D")).toBe(true);
  });

  it("is not the bare letter, another letter, nor with Shift or Alt", () => {
    expect(modKey(key({ key: "s" }), "s")).toBe(false);
    expect(modKey(key({ ctrlKey: true, key: "d" }), "s")).toBe(false);
    expect(modKey(key({ ctrlKey: true, shiftKey: true, key: "s" }), "s")).toBe(false);
    expect(modKey(key({ metaKey: true, altKey: true, key: "s" }), "s")).toBe(false);
  });
});

describe("keyHint", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes Ctrl and the letter, or ⌘ and the letter on a Mac", () => {
    expect(keyHint("S")).toBe("Ctrl S");
    expect(paletteHint()).toBe("Ctrl K");
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
    );
    expect(keyHint("S")).toBe("⌘S");
    expect(paletteHint()).toBe("⌘K");
  });
});
