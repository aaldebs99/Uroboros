import type { ProbeResult } from "@uroboros/ytdlp";
import { describe, expect, it } from "vitest";
import { broadcastTitle } from "./liveTitle.ts";

/** A broadcast's title as its site shows it, from yt-dlp's answer (docs/streams.md#channels). */

const video = (o: Record<string, unknown>) =>
  ({ kind: "video", liveStatus: "is_live", description: null, ...o }) as unknown as ProbeResult;

describe("broadcastTitle", () => {
  it("drops the time yt-dlp adds to a live broadcast's title", () => {
    expect(
      broadcastTitle(
        video({ extractor: "youtube", title: "Watch Sky News live 2026-12-01 02:21" }),
      ),
    ).toBe("Watch Sky News live");
    expect(
      broadcastTitle(
        video({
          extractor: "youtube",
          title: "Premiere 2026-12-01 02:21",
          liveStatus: "is_upcoming",
        }),
      ),
    ).toBe("Premiere 2026-12-01 02:21");
  });

  it("takes a Twitch stream's own title, from its description", () => {
    const lofi = video({
      extractor: "twitch:stream",
      title: "LofiGirl (live) 2026-12-01 02:21",
      description: "lofi hip hop radio 📚  beats to relax/study to",
    });
    expect(broadcastTitle(lofi)).toBe("lofi hip hop radio 📚  beats to relax/study to");
    expect(
      broadcastTitle(video({ extractor: "twitch:stream", title: "Quiet (live) 2026-12-01 02:21" })),
    ).toBe("Quiet (live)");
  });
});
