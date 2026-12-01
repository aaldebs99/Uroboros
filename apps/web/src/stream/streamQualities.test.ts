import type { StreamView } from "@uroboros/contract";
import { describe, expect, it } from "vitest";

import { currentQuality, qualityLabel, qualityOptions } from "./streamQualities";

/** A stream's Quality menu (docs/streams.md "Switching quality"): what the source offers. */

const youtube: StreamView["offers"] = {
  video: [
    { height: 2160, fps: 60, codecs: ["vp9"] },
    { height: 1440, fps: 60, codecs: ["av1", "vp9"] },
    { height: 1080, fps: 60, codecs: ["h264", "av1", "vp9"] },
    { height: 720, fps: 30, codecs: ["h264"] },
  ],
  audio: true,
};

describe("qualityOptions", () => {
  it("lists the heights this browser plays, tallest first, then the audio alone", () => {
    const vp9Only = (codec: "av1" | "vp9") => codec === "vp9";
    expect(qualityOptions(youtube, vp9Only)).toEqual([
      { value: "2160", label: "2160p60", videoCodecs: ["vp9"] },
      { value: "1440", label: "1440p60", videoCodecs: ["vp9"] },
      { value: "1080", label: "1080p60", videoCodecs: ["vp9"] },
      { value: "720", label: "720p", videoCodecs: [] },
      { value: "audio", label: "Audio only", videoCodecs: [] },
    ]);
  });

  it("leaves out a height offered only in codecs this browser can't play smoothly", () => {
    const h264Only = () => false;
    expect(qualityOptions(youtube, h264Only).map((o) => o.value)).toEqual(["1080", "720", "audio"]);
  });

  it("asks about a codec at the height it would play", () => {
    const asked: string[] = [];
    qualityOptions(youtube, (codec, height) => {
      asked.push(`${codec}@${String(height)}`);
      return true;
    });
    expect(asked).toEqual(["vp9@2160", "av1@1440", "vp9@1440", "av1@1080", "vp9@1080"]);
  });

  it("offers no audio alone where the source has none", () => {
    expect(qualityOptions({ video: youtube.video, audio: false }, () => true).at(-1)?.value).toBe(
      "720",
    );
  });
});

describe("qualityLabel", () => {
  it("names a height with its frame rate above 30, the audio alone, and the best available", () => {
    expect(qualityLabel("1080", 60)).toBe("1080p60");
    expect(qualityLabel("1080", 50)).toBe("1080p50");
    expect(qualityLabel("720", 30)).toBe("720p");
    expect(qualityLabel("480", null)).toBe("480p");
    expect(qualityLabel("audio")).toBe("Audio only");
    expect(qualityLabel("best")).toBe("Best available");
  });
});

describe("currentQuality", () => {
  it("is a live switch still waiting, else what plays", () => {
    expect(currentQuality({ quality: "1080", switching: null })).toBe("1080");
    expect(currentQuality({ quality: "1080", switching: "480" })).toBe("480");
  });
});
