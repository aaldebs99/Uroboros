import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

const base = {
  DATABASE_URL: "postgres://u:p@h/db",
  UROBOROS_STORAGE: "filesystem",
  UROBOROS_STORAGE_ROOT: "/media",
  UROBOROS_BOOTSTRAP_USERNAME: "admin",
  UROBOROS_BOOTSTRAP_PASSWORD: "correct horse battery",
};

describe("loadConfig smart search", () => {
  it("is off unless UROBOROS_SMART_SEARCH is true", () => {
    expect(loadConfig(base).smartSearch).toBeNull();
    expect(loadConfig({ ...base, UROBOROS_SMART_SEARCH: "" }).smartSearch).toBeNull();
    expect(loadConfig({ ...base, UROBOROS_SMART_SEARCH: "false" }).smartSearch).toBeNull();
    expect(loadConfig({ ...base, UROBOROS_SMART_SEARCH: "true" }).smartSearch).toEqual({
      model: "base",
      gpu: false,
      threads: 2,
    });
  });

  it("takes the model, the GPU and the threads", () => {
    const on = {
      ...base,
      UROBOROS_SMART_SEARCH: "true",
      UROBOROS_SMART_SEARCH_MODEL: "large",
      UROBOROS_SMART_SEARCH_GPU: "true",
      UROBOROS_SMART_SEARCH_THREADS: "6",
    };
    expect(loadConfig(on).smartSearch).toEqual({ model: "large", gpu: true, threads: 6 });
  });

  it("names a setting it can't read", () => {
    for (const [name, value] of [
      ["UROBOROS_SMART_SEARCH", "yes"],
      ["UROBOROS_SMART_SEARCH_MODEL", "huge"],
      ["UROBOROS_SMART_SEARCH_GPU", "nvenc"],
      ["UROBOROS_SMART_SEARCH_THREADS", "0"],
    ] as const) {
      expect(() => loadConfig({ ...base, [name]: value }), name).toThrow(new RegExp(name));
    }
  });
});
