import { parseInfo, type Format } from "@uroboros/ytdlp";
import { describe, expect, it } from "vitest";
import { offersOf, planForSwitch, publicOffers, resolvedQuality } from "./offers.ts";
import type { StreamPlan } from "./plan.ts";

/** What a source offers, and the plan of a switch to one of them (docs/streams.md). */

function formats(raw: Record<string, unknown>[]): Format[] {
  const info = parseInfo({ id: "v", formats: raw });
  if (info.kind !== "video") throw new Error("not a video");
  return info.formats;
}
const video = (
  id: string,
  vcodec: string,
  height: number,
  extra: Record<string, unknown> = {},
) => ({
  format_id: id,
  vcodec,
  acodec: "none",
  width: Math.round((height * 16) / 9),
  height,
  fps: 30,
  tbr: height * 3,
  dynamic_range: "SDR",
  ...extra,
});
const audio = (id: string, acodec: string) => ({ format_id: id, vcodec: "none", acodec, tbr: 128 });

/** A YouTube video's formats, a little shortened: H.264 to 1080p, VP9 and AV1 above. */
const youtube = formats([
  { format_id: "sb0", vcodec: "none", acodec: "none", format_note: "storyboard" },
  audio("140", "mp4a.40.2"),
  audio("251", "opus"),
  video("160", "avc1.4d400c", 144),
  video("136", "avc1.4d401f", 720),
  video("247", "vp9", 720),
  video("298", "avc1.4d4020", 720, { fps: 60, tbr: 3000 }),
  video("137", "avc1.640028", 1080),
  video("299", "avc1.64002a", 1080, { fps: 60 }),
  video("303", "vp9", 1080, { fps: 60 }),
  video("399", "av01.0.08M.08", 1080),
  video("308", "vp9", 1440, { fps: 60 }),
  video("400", "av01.0.12M.08", 1440),
  video("701", "av01.0.13M.10.0.110.09.16.09.0", 2160, { dynamic_range: "HDR10" }),
  video("315", "vp9", 2160, { fps: 60 }),
  video("hev", "hvc1.1.6.L120.90", 2160),
  video("drm", "avc1.640028", 1080, { has_drm: true }),
]);

/** A Twitch channel's: each height one H.264 format with its own AAC, and audio alone. */
const twitch = formats([
  audio("audio_only", "mp4a.40.2"),
  video("160p", "avc1.4D400C", 160, { acodec: "mp4a.40.2", tbr: 230 }),
  video("480p", "avc1.4D401E", 480, { acodec: "mp4a.40.2", tbr: 1400 }),
  video("720p60", "avc1.4D401F", 720, { acodec: "mp4a.40.2", fps: 60, tbr: 3400 }),
  video("1080p60", "avc1.64002A", 1080, { acodec: "mp4a.40.2", fps: 60, tbr: 6000 }),
]);

/** A YouTube stream's plan at 1080p H.264, its AAC copied. */
const current: StreamPlan = {
  hasVideo: true,
  copyAudio: true,
  codecs: ["avc1.640028", "mp4a.40.2"],
  width: 1920,
  height: 1080,
  bandwidth: 4_500_000,
};

describe("offersOf", () => {
  it("lists the heights tallest first, each with the codecs a stream copies there", () => {
    expect(publicOffers(offersOf(youtube, "on_demand"))).toEqual({
      video: [
        { height: 2160, fps: 60, codecs: ["vp9"] },
        { height: 1440, fps: 60, codecs: ["av1", "vp9"] },
        { height: 1080, fps: 60, codecs: ["h264", "av1", "vp9"] },
        { height: 720, fps: 60, codecs: ["h264", "vp9"] },
        { height: 144, fps: 30, codecs: ["h264"] },
      ],
      audio: true,
    });
  });

  it("keeps a live stream to H.264, as it is shared whatever its viewers' browsers decode", () => {
    expect(publicOffers(offersOf(youtube, "live")).video.map((o) => o.height)).toEqual([
      1080, 720, 144,
    ]);
  });

  it("keeps each height's highest frame rate in each codec", () => {
    const at720 = offersOf(youtube, "on_demand").video.find((o) => o.height === 720);
    expect(at720?.variants.find((v) => v.codec === "h264")).toMatchObject({ fps: 60, tbr: 3000 });
  });

  it("counts a portrait video's height by its shorter side, as yt-dlp's res does", () => {
    const portrait = formats([video("1", "avc1.640028", 1920, { width: 1080 })]);
    expect(publicOffers(offersOf(portrait, "on_demand")).video).toEqual([
      { height: 1080, fps: 30, codecs: ["h264"] },
    ]);
  });

  it("offers no audio alone where the source has none", () => {
    expect(offersOf(formats([video("1", "avc1.640028", 720)]), "on_demand").audio).toBe(false);
  });

  it("keeps a format's own audio, where it carries one", () => {
    const at480 = offersOf(twitch, "live").video.find((o) => o.height === 480);
    expect(at480?.variants[0]?.audio).toEqual({ copy: true, codec: "mp4a.40.2" });
    const at720 = offersOf(youtube, "on_demand").video.find((o) => o.height === 720);
    expect(at720?.variants[0]?.audio).toBeNull();
  });
});

describe("planForSwitch", () => {
  const offers = offersOf(youtube, "on_demand");

  it("takes AV1, then VP9, then H.264 of what the browser decodes at that height", () => {
    expect(planForSwitch(offers, "1440", ["h264", "av1", "vp9"], current)).toEqual({
      hasVideo: true,
      copyAudio: true,
      codecs: ["av01.0.12M.08", "mp4a.40.2"],
      width: 2560,
      height: 1440,
      bandwidth: 4_320_000,
    });
    expect(planForSwitch(offers, "1440", ["h264", "vp9"], current)).toMatchObject({
      codecs: ["vp09.00.50.08", "mp4a.40.2"],
    });
    expect(planForSwitch(offers, "720", ["h264"], current)).toMatchObject({
      codecs: ["avc1.4d4020", "mp4a.40.2"],
      height: 720,
    });
  });

  it("keeps the stream's audio for video alone, and takes a format's own where it has one", () => {
    const encoded = { ...current, copyAudio: false };
    expect(planForSwitch(offers, "720", ["h264"], encoded)).toMatchObject({ copyAudio: false });
    const live = offersOf(twitch, "live");
    expect(planForSwitch(live, "480", ["h264"], encoded)).toMatchObject({
      copyAudio: true,
      codecs: ["avc1.4D401E", "mp4a.40.2"],
      bandwidth: 1_400_000,
    });
  });

  it("switches to the audio alone, without video", () => {
    expect(planForSwitch(offers, "audio", ["h264"], current)).toEqual({
      hasVideo: false,
      copyAudio: true,
      codecs: ["mp4a.40.2"],
      width: null,
      height: null,
      bandwidth: 192_000,
    });
  });

  it("refuses a height the source doesn't offer, or offers only in codecs the browser can't play", () => {
    expect(planForSwitch(offers, "480", ["h264"], current)).toBe(
      "This stream has no 480p version.",
    );
    expect(planForSwitch(offers, "2160", ["h264", "av1"], current)).toBe(
      "This stream has no H.264 or AV1 version at 2160p.",
    );
    expect(
      planForSwitch(
        offersOf(formats([video("1", "avc1.640028", 720)]), "on_demand"),
        "audio",
        ["h264"],
        current,
      ),
    ).toBe("This stream has no audio alone.");
  });
});

describe("resolvedQuality", () => {
  it("names what a stream plays: its height, the audio alone, or the best where it has none", () => {
    expect(resolvedQuality("best", current)).toBe("1080");
    expect(resolvedQuality("best", { ...current, width: 1080, height: 1920 })).toBe("1080");
    expect(resolvedQuality("audio", { ...current, hasVideo: false })).toBe("audio");
    expect(resolvedQuality("best", { ...current, width: null, height: null })).toBe("best");
  });
});
