import type { StreamView } from "@uroboros/contract";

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
    error: null,
    ...over,
  };
}
