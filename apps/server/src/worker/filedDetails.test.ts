import { fixture } from "@uroboros/ytdlp/testing";
import { VideoInfo } from "@uroboros/ytdlp";
import { describe, expect, it } from "vitest";
import { filedInfo } from "./filedDetails.ts";

/**
 * What a stored video's media row says (docs/downloads.md "Live links", docs/library.md): a live
 * recording's length is its file's, its chapters end where the file does, and its title loses the
 * time yt-dlp adds to a live one; any video the site gave no length takes its file's.
 */

async function info(fields: Record<string, unknown>): Promise<VideoInfo> {
  return VideoInfo.parse({ ...(JSON.parse(await fixture("info-clip.json")) as object), ...fields });
}

const chapter = (start: number, end: number, title: string) => ({
  start_time: start,
  end_time: end,
  title,
});

describe("filedInfo", () => {
  it("files a recording at its file's length, its chapters ending where the file does", async () => {
    // Twitch's answer as the recording began, 26 minutes in, for a file of over ten hours.
    const began = await info({
      duration: 1592,
      live_status: "is_live",
      chapters: [chapter(0, 1592, "Golf With Your Friends")],
    });
    const filed = filedInfo(began, 36_945.5, true);
    expect(filed.duration).toBe(36_945.5);
    expect(filed.chapters).toEqual([
      { startTime: 0, endTime: 36_945.5, title: "Golf With Your Friends" },
    ]);
  });

  it("leaves out a recording's chapters that begin past its file's end", async () => {
    // Asked again once a recording was stopped, while the broadcast went on.
    const asked = await info({
      duration: 4000,
      live_status: "is_live",
      chapters: [
        chapter(0, 1000, "Golf"),
        chapter(1000, 3000, "Hunt"),
        chapter(3000, 4000, "Chat"),
      ],
    });
    expect(filedInfo(asked, 2500, true).chapters).toEqual([
      { startTime: 0, endTime: 1000, title: "Golf" },
      { startTime: 1000, endTime: 2500, title: "Hunt" },
    ]);
  });

  it("keeps a recording's length from its site when the file has none", async () => {
    const asked = await info({ duration: 1592, live_status: "was_live" });
    expect(filedInfo(asked, null, true).duration).toBe(1592);
  });

  it("drops the time yt-dlp adds to a live broadcast's title", async () => {
    const live = await info({ title: "Lofi beats 2026-12-11 21:06", live_status: "is_live" });
    expect(filedInfo(live, 10, true).title).toBe("Lofi beats");
    const over = await info({ title: "Lofi beats 2026-12-11 21:06", live_status: "was_live" });
    expect(filedInfo(over, 10, true).title).toBe("Lofi beats 2026-12-11 21:06");
  });

  it("files any other video at its site's length, its file's only when the site gave none", async () => {
    const cut = await info({ duration: 600, chapters: [chapter(0, 600, "Whole")] });
    // A profile may cut a video short: the media is still the site's video, chapters and all.
    expect(filedInfo(cut, 30, false)).toMatchObject({
      duration: 600,
      chapters: [{ startTime: 0, endTime: 600, title: "Whole" }],
    });
    const unknown = await info({ duration: null });
    expect(filedInfo(unknown, 11.3, false).duration).toBe(11.3);
  });
});
