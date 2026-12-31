import { fakeApi } from "@/test/fakeApi";

/** The Downloads page's tests' people, profile, downloads and api (downloads/*.test.tsx). */

export const T = "2026-11-22T10:00:00.000Z";
export const PID = "0190a3f2-7c1e-7000-8000-0000000000a1";
export const member = {
  id: "0190a3f2-7c1e-7000-8000-000000000001",
  displayName: "Alice",
  email: null,
  role: "member" as const,
  method: "local" as const,
  isBootstrap: false,
};
export const admin = { ...member, role: "admin" as const };

const profiles = [
  {
    id: PID,
    name: "Best up to 1080p (MP4)",
    format: "b",
    mergeFormat: "mp4",
    videoCodec: null,
    audioOnly: false,
    audioFormat: null,
    extraArgs: [],
    subtitles: { enabled: true, languages: ["en"], automatic: true },
    builtIn: true,
    isDefault: true,
    revision: "r1",
  },
];

export const download = (over: Record<string, unknown> = {}) => ({
  id: "0190a3f2-7c1e-7000-8000-0000000000d1",
  owner: { id: member.id, displayName: "Alice" },
  url: "https://www.youtube.com/watch?v=a",
  title: "Big Buck Bunny",
  extractor: "youtube",
  videoId: "a",
  profileId: PID,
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
  ...over,
});

/** The api the page asks, with `over`'s routes besides. */
export function api(over: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    "GET /api/format-profiles": () => Response.json(profiles),
    "GET /api/downloads": () => Response.json([]),
    "GET /api/downloads/links": () => Response.json([]),
    ...over,
  });
}
