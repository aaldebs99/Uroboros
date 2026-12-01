import { afterEach, describe, expect, it, vi } from "vitest";

import { decodesSmoothly, smoothVideoCodecs } from "./videoCodecs";

/**
 * What a browser says it decodes smoothly, which a stream copies (docs/streams.md "Starting"):
 * AV1 and VP9 beyond the H.264 every browser plays.
 */

type Answer = Partial<MediaCapabilitiesDecodingInfo>;

/** A browser whose MediaCapabilities answers `answer` for each codec string asked about. */
function capabilities(answer: (codecs: string) => Answer | Error) {
  const decodingInfo = vi.fn((config: MediaDecodingConfiguration) => {
    const type = config.video?.contentType ?? "";
    const result = answer(/codecs="([^"]+)"/.exec(type)?.[1] ?? "");
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  });
  Object.defineProperty(navigator, "mediaCapabilities", {
    value: { decodingInfo },
    configurable: true,
  });
  return decodingInfo;
}

const smooth: Answer = { supported: true, smooth: true, powerEfficient: true };

afterEach(() => {
  Reflect.deleteProperty(navigator, "mediaCapabilities");
});

describe("smoothVideoCodecs", () => {
  it("says AV1 and VP9 where both decode smoothly at the quality's height", async () => {
    const asked = capabilities(() => smooth);
    expect(await smoothVideoCodecs("best")).toEqual(["av1", "vp9"]);
    // The best available reaches 2160p, at 60 fps, as YouTube's 4K often is.
    expect(asked).toHaveBeenCalledWith({
      type: "media-source",
      video: expect.objectContaining({
        contentType: 'video/mp4; codecs="av01.0.13M.08"',
        width: 3840,
        height: 2160,
        framerate: 60,
      }) as unknown,
    });
  });

  it("asks at a height the source offers, as a switch to it does", async () => {
    const asked = capabilities(() => smooth);
    await smoothVideoCodecs("1440");
    expect(asked).toHaveBeenCalledWith({
      type: "media-source",
      video: expect.objectContaining({
        contentType: 'video/mp4; codecs="av01.0.12M.08"',
        width: 2560,
        height: 1440,
      }) as unknown,
    });
    await smoothVideoCodecs("720");
    expect(asked).toHaveBeenCalledWith({
      type: "media-source",
      video: expect.objectContaining({
        contentType: 'video/mp4; codecs="vp09.00.40.08"',
        width: 1280,
        height: 720,
      }) as unknown,
    });
  });

  it("leaves out a codec that decodes but not smoothly, or not at all", async () => {
    capabilities((codecs) =>
      codecs.startsWith("av01") ? { supported: true, smooth: false } : { supported: false },
    );
    expect(await smoothVideoCodecs("best")).toEqual([]);
    capabilities((codecs) => (codecs.startsWith("vp09") ? smooth : { supported: false }));
    expect(await smoothVideoCodecs("best")).toEqual(["vp9"]);
  });

  it("says nothing where the browser can't be asked, or fails to answer", async () => {
    // jsdom has no MediaCapabilities, as some browsers don't: H.264 alone.
    expect(await smoothVideoCodecs("best")).toEqual([]);
    capabilities(() => new Error("not allowed"));
    expect(await smoothVideoCodecs("best")).toEqual([]);
  });

  it("says nothing for Apple's own HLS player, untried with AV1 and VP9", async () => {
    const asked = capabilities(() => smooth);
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
    expect(await smoothVideoCodecs("best")).toEqual([]);
    expect(asked).not.toHaveBeenCalled();
  });

  it("asks nothing for audio alone", async () => {
    const asked = capabilities(() => smooth);
    expect(await smoothVideoCodecs("audio")).toEqual([]);
    expect(asked).not.toHaveBeenCalled();
  });
});

describe("decodesSmoothly", () => {
  it("takes H.264 as played everywhere, and asks about the rest at the stream's height", async () => {
    const asked = capabilities((codecs) =>
      codecs.startsWith("av01") ? { supported: true, smooth: false } : smooth,
    );
    expect(await decodesSmoothly("h264", 2160)).toBe(true);
    expect(await decodesSmoothly("av1", 2160)).toBe(false);
    expect(await decodesSmoothly("vp9", 1600)).toBe(true);
    // A height between two asked about counts as the taller.
    expect(asked).toHaveBeenLastCalledWith({
      type: "media-source",
      video: expect.objectContaining({ height: 2160 }) as unknown,
    });
  });
});
