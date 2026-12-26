import { describe, expect, it } from "vitest";
import {
  CLIP_NAME_CHARS,
  RenameClipBody,
  SavedClip,
  SaveClipAnswer,
  SaveClipBody,
} from "./index.ts";

const entry = {
  id: "0190a3f2-7c1e-7000-8000-000000000001",
  mediaId: "0190a3f2-7c1e-7000-8000-000000000002",
  title: "Big Buck Bunny",
  channel: "Blender",
  uploadDate: null,
  duration: 596,
  thumbnailUrl: null,
  previewUrl: null,
  hasVideo: true,
  profileName: null,
  origin: "download",
  sizeBytes: 1,
  container: "mp4",
  addedAt: "2026-11-26T00:00:00.000Z",
  progress: null,
  tags: [],
  kept: false,
  subscription: null,
  channelKey: null,
  sponsorLabel: null,
};

describe("saved clips", () => {
  it("parses a clip with its video, named or not", () => {
    const clip = {
      id: "0190a3f2-7c1e-7000-8000-0000000000c1",
      start: 62,
      end: 90.5,
      name: null,
      savedAt: "2026-11-28T00:00:00.000Z",
      entry,
    };
    expect(SavedClip.parse(clip)).toEqual(clip);
    expect(SavedClip.parse({ ...clip, name: "The bunny wakes" }).name).toBe("The bunny wakes");
  });

  it("answers a save with the clip and whether that save made it", () => {
    const clip = {
      id: "0190a3f2-7c1e-7000-8000-0000000000c1",
      start: 62,
      end: 90,
      name: null,
      savedAt: "2026-11-28T00:00:00.000Z",
      entry,
    };
    expect(SaveClipAnswer.parse({ clip, created: false })).toEqual({ clip, created: false });
  });

  it("saves a range at least a second long", () => {
    expect(SaveClipBody.parse({ start: 62, end: 90 })).toEqual({ start: 62, end: 90 });
    expect(SaveClipBody.safeParse({ start: 62, end: 62.5 }).success).toBe(false);
  });

  it("renames to a trimmed name of at most 200 characters, or back to none", () => {
    expect(RenameClipBody.parse({ name: "  Intro  " })).toEqual({ name: "Intro" });
    expect(RenameClipBody.parse({ name: null })).toEqual({ name: null });
    expect(RenameClipBody.parse({ name: "   " })).toEqual({ name: "" });
    expect(CLIP_NAME_CHARS).toBe(200);
    expect(RenameClipBody.safeParse({ name: "x".repeat(201) }).success).toBe(false);
  });
});
