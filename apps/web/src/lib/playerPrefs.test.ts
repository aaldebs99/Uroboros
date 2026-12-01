import { afterEach, describe, expect, it, vi } from "vitest";

import {
  LOW_LATENCY_KEY,
  readLowLatency,
  readSubtitleLang,
  readVolume,
  storeLowLatency,
  storeSubtitleLang,
  storeVolume,
  SUBTITLES_KEY,
  VOLUME_KEY,
} from "./playerPrefs";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("player volume preference", () => {
  it("round-trips the volume and mute", () => {
    storeVolume({ volume: 0.35, muted: true });
    expect(readVolume()).toEqual({ volume: 0.35, muted: true });
  });

  it("is null when nothing is saved, and ignores junk", () => {
    expect(readVolume()).toBeNull();
    for (const junk of ["not json", '{"volume":2,"muted":false}', '{"volume":0.5}', "null"]) {
      localStorage.setItem(VOLUME_KEY, junk);
      expect(readVolume()).toBeNull();
    }
  });

  it("survives a storage that throws", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(readVolume()).toBeNull();
    expect(() => {
      storeVolume({ volume: 1, muted: false });
    }).not.toThrow();
  });
});

describe("player subtitle preference", () => {
  it("is off until a language is saved, and off again once cleared", () => {
    expect(readSubtitleLang()).toBeNull();
    storeSubtitleLang("fr");
    expect(readSubtitleLang()).toBe("fr");
    storeSubtitleLang(null);
    expect(readSubtitleLang()).toBeNull();
    expect(localStorage.getItem(SUBTITLES_KEY)).toBeNull();
  });

  it("survives a storage that throws", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    });
    expect(readSubtitleLang()).toBeNull();
    expect(() => {
      storeSubtitleLang("fr");
      storeSubtitleLang(null);
    }).not.toThrow();
  });
});

describe("live streams' low latency preference", () => {
  it("is on until the viewer turns it off, and remembers either", () => {
    expect(readLowLatency()).toBe(true);
    storeLowLatency(false);
    expect(localStorage.getItem(LOW_LATENCY_KEY)).toBe("off");
    expect(readLowLatency()).toBe(false);
    storeLowLatency(true);
    expect(readLowLatency()).toBe(true);
  });

  it("is on where storage throws", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    });
    expect(readLowLatency()).toBe(true);
    expect(() => {
      storeLowLatency(false);
    }).not.toThrow();
  });
});
