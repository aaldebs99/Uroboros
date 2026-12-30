import { describe, expect, it } from "vitest";
import { parseInfo, PlaylistInfo, VideoInfo } from "./info.ts";
import { LineSplitter } from "./lines.ts";
import { MARKER, parseMarkedLine, type MarkedLine, type ProgressEvent } from "./progress.ts";
import { fixture } from "./testFake.ts";

async function json(name: string): Promise<unknown> {
  return JSON.parse(await fixture(name));
}

describe("parseInfo on recorded yt-dlp output", () => {
  it("types a video with its formats, thumbnails and uploader", async () => {
    const info = parseInfo(await json("probe-video.json"));
    if (info.kind !== "video") throw new Error(`expected a video, got ${info.kind}`);
    expect(info).toMatchObject({
      id: "aqz-KE-bpKQ",
      duration: 635,
      channelId: "UCSMOQeBJ2RAnuFungnQOxLg",
      uploaderId: "@BlenderOfficial",
      extractorKey: "Youtube",
      url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
    });
    expect(info.formats.map((f) => f.formatId)).toContain("401");
    expect(info.formats.find((f) => f.formatId === "401")).toMatchObject({
      height: 2160,
      fps: 60,
      acodec: "none",
      ext: "mp4",
    });
    expect(info.thumbnails.length).toBeGreaterThan(0);
    expect(info.thumbnail).toMatch(/^https:\/\/i\.ytimg\.com\//);
    expect(info.chapters).toEqual([]);
  });

  it("types a flat playlist and its stub entries", async () => {
    const info = parseInfo(await json("probe-playlist.json"));
    expect(info.kind).toBe("playlist");
    if (info.kind === "video") return;
    expect(info.id).toBe("PLa1F2ddGya_8NhFM-rx_xh5SlIGbHyrZZ");
    expect(info.channelId).toBe("UCSMOQeBJ2RAnuFungnQOxLg");
    expect(info.entries).toHaveLength(1);
    expect(info.entries[0]).toMatchObject({ id: "bLojKyJx7fA", kind: "video" });
  });

  it("recognises a channel's own listing", async () => {
    const info = parseInfo(await json("probe-channel.json"));
    expect(info.kind).toBe("channel");
    if (info.kind === "video") return;
    expect(info.entries.map((e) => e.id)).toEqual(["pvUy69I_Xuk", "mHrHLqQj7Ts", "dVrELpmfcEQ"]);
    expect(info.entries[0]?.duration).toBe(1681);
  });
});

describe("a channel's root listing", () => {
  it("keeps each tab's own entries when yt-dlp nests them (current yt-dlp)", async () => {
    const info = parseInfo(await json("probe-channel-root-nested.json"));
    if (info.kind === "video") throw new Error("expected a listing");
    expect(info.entries.map((t) => [t.kind, t.url, t.children?.length])).toEqual([
      ["playlist", "https://www.youtube.com/@LinusTechTips/videos", 3],
      ["playlist", "https://www.youtube.com/@LinusTechTips/streams", 3],
      ["playlist", "https://www.youtube.com/@LinusTechTips/shorts", 3],
    ]);
    expect(info.entries[0]?.children?.[0]).toMatchObject({ kind: "video", id: "qiLUvCt3k6g" });
  });

  it("leaves children null for an older yt-dlp's tab stubs, which must be listed again", async () => {
    const info = parseInfo(await json("probe-channel-root.json"));
    if (info.kind === "video") throw new Error("expected a listing");
    expect(info.entries.map((t) => [t.kind, t.children])).toEqual([
      ["playlist", null],
      ["playlist", null],
      ["playlist", null],
    ]);
  });
});

describe("lenient validation", () => {
  it("keeps going through wrong types, unknown fields and broken list items", () => {
    const info = VideoInfo.parse({
      id: "x",
      title: 42,
      duration: "long",
      brand_new_field: { nested: true },
      formats: [
        { format_id: "18", height: 360, vcodec: "avc1", unknown: 1 },
        { height: 720 },
        null,
        "garbage",
      ],
      chapters: [{ start_time: 0, end_time: 10, title: "Intro" }, { title: "no start" }],
      subtitles: { en: [{ ext: "vtt", url: "https://x/en.vtt" }, 5], de: "nope", fr: [] },
      thumbnails: "not a list",
    });
    expect(info.title).toBeNull();
    expect(info.duration).toBeNull();
    expect(info.formats).toHaveLength(1);
    expect(info.formats[0]).toMatchObject({ formatId: "18", height: 360, width: null });
    expect(info.chapters).toEqual([{ startTime: 0, endTime: 10, title: "Intro" }]);
    expect(info.subtitles).toEqual({ en: [{ ext: "vtt", url: "https://x/en.vtt", name: null }] });
    expect(info.thumbnails).toEqual([]);
    expect(info).not.toHaveProperty("brand_new_field");
  });

  it("reads the SponsorBlock segments a download's info.json carries, dropping broken ones", () => {
    const info = VideoInfo.parse({
      id: "x",
      sponsorblock_chapters: [
        { start_time: 49.04, end_time: 69, category: "sponsor", type: "skip", _categories: [] },
        { start_time: 120, end_time: 120, category: "poi_highlight", type: "poi" },
        { start_time: "soon", end_time: 10, category: "sponsor" },
        { start_time: 1, end_time: 2 },
      ],
    });
    expect(info.sponsorSegments).toEqual([
      { startTime: 49.04, endTime: 69, category: "sponsor", type: "skip" },
      { startTime: 120, endTime: 120, category: "poi_highlight", type: "poi" },
    ]);
    expect(VideoInfo.parse({ id: "y", sponsorblock_chapters: [] }).sponsorSegments).toEqual([]);
  });

  it("says when SponsorBlock was never asked: no sponsorblock_chapters at all", () => {
    expect(VideoInfo.parse({ id: "y" }).sponsorSegments).toBeNull();
    expect(VideoInfo.parse({ id: "y", sponsorblock_chapters: "soon" }).sponsorSegments).toBeNull();
  });

  it("drops null playlist entries (unavailable videos) rather than failing", () => {
    const info = PlaylistInfo.parse({
      _type: "playlist",
      id: "PL1",
      entries: [null, { id: "a", _type: "url", url: "https://www.youtube.com/watch?v=a" }],
    });
    expect(info.entries.map((e) => e.id)).toEqual(["a"]);
  });

  it("marks nested playlists (channel tabs) as playlist entries", () => {
    const info = PlaylistInfo.parse({
      _type: "playlist",
      id: "UC1",
      channel_id: "UC1",
      entries: [
        { id: "UC1", _type: "url", ie_key: "YoutubeTab", url: "https://www.youtube.com/@x/videos" },
      ],
    });
    expect(info.kind).toBe("channel");
    expect(info.entries[0]?.kind).toBe("playlist");
  });

  it("keeps yt-dlp's media type on videos and listing entries", () => {
    expect(VideoInfo.parse({ id: "a", media_type: "short" }).mediaType).toBe("short");
    expect(VideoInfo.parse({ id: "a" }).mediaType).toBeNull();
    const info = PlaylistInfo.parse({
      _type: "playlist",
      id: "PL1",
      entries: [
        { id: "a", _type: "url", url: "https://www.youtube.com/shorts/a", media_type: "short" },
      ],
    });
    expect(info.entries[0]?.mediaType).toBe("short");
  });

  it("keeps a format's link and headers, and YouTube's last-modified time from the link", () => {
    const info = VideoInfo.parse({
      id: "x",
      formats: [
        {
          format_id: "137",
          url: "https://rr1.googlevideo.com/videoplayback?itag=137&lmt=1734567890123456&clen=99",
          http_headers: { "User-Agent": "yt-dlp" },
        },
        { format_id: "hls-720", url: "https://cdn.example/720.m3u8", http_headers: 7 },
        { format_id: "bare" },
      ],
    });
    expect(info.formats.map((f) => [f.formatId, f.lastModified, f.httpHeaders])).toEqual([
      ["137", "1734567890123456", { "User-Agent": "yt-dlp" }],
      ["hls-720", null, {}],
      ["bare", null, {}],
    ]);
    expect(info.formats.map((f) => f.url)).toEqual([
      "https://rr1.googlevideo.com/videoplayback?itag=137&lmt=1734567890123456&clen=99",
      "https://cdn.example/720.m3u8",
      null,
    ]);
  });

  it("still requires an id", () => {
    expect(() => parseInfo({ title: "no id" })).toThrow();
  });
});

interface Transcript {
  stdout: string;
  stderr: string;
}

function marked(text: string): MarkedLine[] {
  return text
    .split("\n")
    .map(parseMarkedLine)
    .filter((line) => line !== null);
}

describe("progress lines", () => {
  it("parses a recorded download, from the first bytes to the finished file", async () => {
    const transcript = (await json("download-clip.json")) as Transcript;
    const lines = [...marked(transcript.stdout), ...marked(transcript.stderr)];
    const events = lines.flatMap((l) => (l.type === "progress" ? [l.event] : []));
    const files = lines.flatMap((l) => (l.type === "file" ? [l.file] : []));
    expect(events[0]).toMatchObject({
      phase: "downloading",
      state: "running",
      videoId: "clip",
      downloadedBytes: 1024,
      totalBytes: 46154,
      totalIsEstimate: false,
      speed: null,
    });
    const finished = events.find((e) => e.phase === "downloading" && e.state === "finished");
    expect(finished?.downloadedBytes).toBe(46154);
    expect(finished?.speed).toBeGreaterThan(0);
    expect(events.filter((e) => e.phase === "postprocessing").map((e) => e.state)).toEqual([
      "started",
      "finished",
    ]);
    expect(files).toEqual([
      { videoId: "clip", path: "{{cwd}}/clip.mp4", infoJsonPath: "{{cwd}}/clip.info.json" },
    ]);
  });

  it("reads fragments, estimates, NA values and the merger", () => {
    const fragment = parseMarkedLine(
      `${MARKER}\tdownload\t"vid"\t{"status": "downloading", "downloaded_bytes": 500, "total_bytes_estimate": 9000, "eta": "NA", "fragment_index": 3, "fragment_count": 12}`,
    );
    expect(fragment).toMatchObject({
      type: "progress",
      event: {
        totalBytes: 9000,
        totalIsEstimate: true,
        eta: null,
        fragmentIndex: 3,
        fragmentCount: 12,
      } satisfies Partial<ProgressEvent>,
    });
    const merge = parseMarkedLine(
      `${MARKER}\tpostprocess\t"NA"\t{"status": "processing", "postprocessor": "Merger"}`,
    );
    expect(merge).toMatchObject({
      event: { phase: "merging", state: "running", videoId: null, postprocessor: "Merger" },
    });
  });

  it("reads the size of what yt-dlp picked, exact or estimated, or none", () => {
    expect(parseMarkedLine(`${MARKER}\tsize\t"vid"\t722647490\t"not_live"`)).toEqual({
      type: "size",
      size: { videoId: "vid", bytes: 722647490, live: false },
    });
    // yt-dlp's estimates are floats (tbr × duration); a live stream has neither field.
    expect(parseMarkedLine(`${MARKER}\tsize\t"vid"\t1234.6`)).toMatchObject({
      size: { bytes: 1235 },
    });
    for (const unknown of ["NA", '"NA"', "null", '"big"', "-5"]) {
      expect(parseMarkedLine(`${MARKER}\tsize\t"vid"\t${unknown}`)).toEqual({
        type: "size",
        size: { videoId: "vid", bytes: null, live: false },
      });
    }
  });

  it("reads whether what yt-dlp picked is a live broadcast", () => {
    expect(parseMarkedLine(`${MARKER}\tsize\t"v1"\tNA\t"is_live"`)).toEqual({
      type: "size",
      size: { videoId: "v1", bytes: null, live: true },
    });
    for (const other of ['"was_live"', '"post_live"', "NA"]) {
      expect(parseMarkedLine(`${MARKER}\tsize\t"v1"\t5\t${other}`)).toMatchObject({
        size: { live: false },
      });
    }
  });

  it("ignores ordinary output and malformed marked lines", () => {
    for (const line of [
      "[download] Destination: clip.mp4",
      `${MARKER}\tdownload\t"x"\tnot json`,
      `${MARKER}\tdownload\t"x"\t[1,2]`,
      `${MARKER}\tfile\t"x"\t42\t"x.info.json"`,
      `${MARKER}\tsomething\t"x"\t{}`,
      MARKER,
    ]) {
      expect(parseMarkedLine(line)).toBeNull();
    }
  });

  it("survives a progress line split across chunks at any byte", async () => {
    const transcript = (await json("download-clip.json")) as Transcript;
    const expected = marked(transcript.stdout);
    for (const size of [1, 7, 64, 1000]) {
      const splitter = new LineSplitter();
      const got: MarkedLine[] = [];
      for (let i = 0; i < transcript.stdout.length; i += size) {
        for (const line of splitter.push(transcript.stdout.slice(i, i + size))) {
          const parsed = parseMarkedLine(line);
          if (parsed !== null) got.push(parsed);
        }
      }
      splitter.flush();
      expect(got).toEqual(expected);
    }
  });
});
