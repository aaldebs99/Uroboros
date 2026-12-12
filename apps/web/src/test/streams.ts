import type { StreamChannel, StreamCheck, StreamView } from "@uroboros/contract";

/** A stream view for tests (docs/streams.md): a running live stream unless `over` says. */
export function streamView(over: Partial<StreamView> = {}): StreamView {
  const id = over.id ?? "0190a3f2-7c1e-7000-8000-0000000000d1";
  return {
    id,
    url: "https://www.twitch.tv/somebody",
    quality: "1080",
    state: "running",
    mode: "live",
    title: "Somebody's stream",
    channel: "somebody",
    thumbnailUrl: null,
    releaseAt: null,
    duration: null,
    period: null,
    pulled: { startS: 0, endS: 60 },
    viewers: 1,
    masterUrl: `/api/streams/${id}/master.m3u8`,
    video: { codec: "h264", height: 1080 },
    streamId: "0190a3f2-7c1e-7000-8000-0000000000f1",
    offers: { video: [], audio: false },
    switching: null,
    switchError: null,
    error: null,
    vod: null,
    ...over,
  };
}

export const CHECK_ID = "0190a3f2-7c1e-7000-8000-0000000000c1";

/** A link's check for tests (docs/streams.md#checking-a-link): still checking unless `over` says. */
export function streamCheck(over: Partial<StreamCheck> = {}): StreamCheck {
  return {
    id: CHECK_ID,
    url: "https://www.twitch.tv/somebody",
    outcome: null,
    title: null,
    thumbnailUrl: null,
    releaseAt: null,
    channel: null,
    error: null,
    ...over,
  };
}

/** A saved stream channel for tests (docs/streams.md#channels): offline unless `over` says. */
export function streamChannel(over: Partial<StreamChannel> = {}): StreamChannel {
  return {
    id: "0190a3f2-7c1e-7000-8000-0000000000e1",
    name: "Somebody",
    site: "twitch",
    liveUrl: "https://www.twitch.tv/somebody",
    checkMinutes: 5,
    notify: true,
    showInLibrary: true,
    live: {
      state: "offline",
      title: null,
      thumbnailUrl: null,
      since: null,
      releaseAt: null,
      checkedAt: "2026-11-30T18:00:00.000Z",
    },
    vod: null,
    failures: 0,
    error: null,
    createdAt: "2026-11-30T17:00:00.000Z",
    ...over,
  };
}
