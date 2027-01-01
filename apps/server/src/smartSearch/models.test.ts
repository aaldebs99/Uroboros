import { describe, expect, it } from "vitest";
import { MODELS, SMART_SEARCH_MODELS } from "./models.ts";

describe("smart search's models", () => {
  it("pins every file to a revision and a checksum, so what runs is what was reviewed", () => {
    for (const name of SMART_SEARCH_MODELS) {
      const model = MODELS[name];
      expect(model.revision).toMatch(/^[0-9a-f]{40}$/);
      for (const file of model.files) {
        expect(file.sha256, file.path).toMatch(/^[0-9a-f]{64}$/);
        expect(file.bytes, file.path).toBeGreaterThan(0);
      }
      const paths = model.files.map((f) => f.path);
      expect(paths).toContain(model.pictures);
      expect(paths).toContain(model.text);
      expect(paths).toContain("tokenizer.json");
    }
  });

  it("names each so that vectors of one are never compared with another's", () => {
    const ids = SMART_SEARCH_MODELS.map((name) => MODELS[name].id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
