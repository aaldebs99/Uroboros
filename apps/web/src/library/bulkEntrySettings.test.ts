import { describe, expect, it } from "vitest";

import {
  bulkPatches,
  overlay,
  startBulk,
  withReset,
  withValue,
  type BulkState,
} from "@/lib/bulkForm";
import { entryFixture, RETAINED } from "@/test/libraryEntry";

import {
  changedLabels,
  channelProblem,
  entrySettings,
  tagKey,
  tagOverflow,
  toEntryPatch,
  type EntrySetting,
  type EntryValues,
} from "./bulkEntrySettings";

const a = entryFixture({
  id: "0190a3f2-7c1e-7000-8000-00000000000a",
  title: "A",
  channel: "Blender",
  tags: ["live", "music"],
  subscription: RETAINED,
});
const b = entryFixture({
  id: "0190a3f2-7c1e-7000-8000-00000000000b",
  title: "B",
  channel: "NASA",
  tags: ["music", "space"],
});
const entries = [a, b];
const { spec, tags } = entrySettings(entries);
const patches = (state: BulkState<EntryValues, EntrySetting>) =>
  bulkPatches(entries, state, spec, toEntryPatch, (e) => e.id);

describe("editing several videos' settings", () => {
  it("lists every tag any of them has, and says which they share", () => {
    expect(tags).toEqual(["live", "music", "space"]);
    const state = startBulk(entries, spec);
    expect(state.mixed.has(tagKey("live"))).toBe(true);
    expect(state.mixed.has(tagKey("music"))).toBe(false);
    expect(state.shown[tagKey("music")]).toBe(true);
    expect(state.mixed.has("channel")).toBe(true);
  });

  it("unticking a tag takes it from all of them, each keeping its others", () => {
    const state = withValue(startBulk(entries, spec), spec, tagKey("music"), false);
    expect(patches(state)).toEqual([
      { id: a.id, patch: { tags: ["live"] } },
      { id: b.id, patch: { tags: ["space"] } },
    ]);
  });

  it("ticking a mixed tag gives it to those without it alone", () => {
    const state = withValue(startBulk(entries, spec), spec, tagKey("live"), true);
    expect(patches(state)).toEqual([{ id: b.id, patch: { tags: ["live", "music", "space"] } }]);
  });

  it("an added tag reaches each of them, once", () => {
    const state = withValue(startBulk(entries, spec), spec, "addTags", ["space", "new"]);
    expect(patches(state)).toEqual([
      { id: a.id, patch: { tags: ["live", "music", "new", "space"] } },
      { id: b.id, patch: { tags: ["music", "new", "space"] } },
    ]);
  });

  it("names one channel for all, sending it only to those not in it already", () => {
    const state = withValue(startBulk(entries, spec), spec, "channel", " NASA ");
    expect(patches(state)).toEqual([{ id: a.id, patch: { details: { creator: "NASA" } } }]);
    expect(channelProblem(" ")).toBe("Name their channel.");
    expect(channelProblem(" ", true)).toBe("Name its channel.");
    expect(channelProblem("x".repeat(201))).toMatch(/^Up to \d+ characters\.$/);
    expect(channelProblem("NASA")).toBeNull();
  });

  it("offers Keep only where a subscription's retention could remove the video, and sends it there alone", () => {
    const state = startBulk(entries, spec);
    expect(state.applicable.has("kept")).toBe(true);
    expect(patches(withValue(state, spec, "kept", true))).toEqual([
      { id: a.id, patch: { kept: true } },
    ]);
    expect(startBulk([b], entrySettings([b]).spec).applicable.has("kept")).toBe(false);
  });

  it("sends nothing for a setting reset, or for a video already as asked", () => {
    let state = withValue(startBulk(entries, spec), spec, tagKey("music"), false);
    state = withReset(state, spec, tagKey("music"));
    expect(patches(state)).toEqual([]);
    expect(patches(withValue(startBulk(entries, spec), spec, tagKey("music"), true))).toEqual([]);
  });

  it("names the videos that would hold more tags than allowed", () => {
    const full = entryFixture({
      title: "Full",
      tags: Array.from({ length: 20 }, (_, i) => `t${String(i)}`),
    });
    const settings = entrySettings([full, b]).spec;
    const state = withValue(startBulk([full, b], settings), settings, "addTags", ["extra"]);
    expect(tagOverflow([full, b], (e) => overlay(state, settings, e).next)).toEqual(["Full"]);
  });

  it("says what will change, each kind once", () => {
    expect(changedLabels(["channel", tagKey("music"), "addTags", "kept"])).toEqual([
      "Channel",
      "Tags",
      "Keep",
    ]);
  });
});
