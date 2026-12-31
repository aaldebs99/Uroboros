import type { Download, Export, Notice, ReadyPreview } from "@uroboros/contract";

/** Fixtures for the bell: a download, a copy, a notice and a preview waiting for a pick. */

const T = "2026-11-24T18:00:00.000Z";

export const downloadFixture = (over: Partial<Download> = {}): Download => ({
  id: "0190a3f2-7c1e-7000-8000-0000000000d1",
  owner: { id: "0190a3f2-7c1e-7000-8000-000000000001", displayName: "Alice" },
  url: "https://www.youtube.com/watch?v=a",
  title: "Big Buck Bunny",
  extractor: "youtube",
  videoId: "a",
  profileId: "0190a3f2-7c1e-7000-8000-0000000000a1",
  fetchKey: "fetch|youtube|a|p|r1",
  state: "running",
  progress: null,
  errorKind: null,
  errorMessage: null,
  stderrTail: [],
  retryAt: null,
  sizeHold: null,
  endWaitSince: null,
  site: null,
  withCookies: false,
  attempts: 1,
  createdAt: T,
  startedAt: T,
  finishedAt: null,
  audioOnly: false,
  video: null,
  hidden: false,
  versionOf: null,
  ...over,
});

export const copyFixture = (over: Partial<Export> = {}): Export => ({
  id: "0190a3f2-7c1e-7000-8000-0000000000e1",
  entryId: "0190a3f2-7c1e-7000-8000-0000000000e2",
  title: "GTA VI at 60 FPS",
  state: "running",
  progress: 0.25,
  encoder: "libx264",
  error: null,
  sizeBytes: null,
  keptSeconds: 903.5,
  cutSeconds: 104.5,
  createdAt: T,
  fileUrl: null,
  current: true,
  clip: null,
  ...over,
});

export const noticeFixture = (over: Partial<Notice> = {}): Notice => ({
  id: "0190a3f2-7c1e-7000-8000-0000000000f1",
  kind: "downloads",
  title: "Ready: Big Buck Bunny",
  body: null,
  path: "/library/0190a3f2-7c1e-7000-8000-0000000000e2",
  createdAt: T,
  read: false,
  ...over,
});

/** A pasted playlist waiting for a pick, with 23.5 hours of its day left. */
export const readyFixture = (over: Partial<ReadyPreview> = {}): ReadyPreview => ({
  id: "0190a3f2-7c1e-7000-8000-0000000000b1",
  url: "https://www.youtube.com/playlist?list=PL1",
  title: "Blender Feature Demos",
  kind: "playlist",
  entries: 3,
  selected: 2,
  expiresAt: new Date(Date.now() + 23.5 * 3600_000).toISOString(),
  ...over,
});
