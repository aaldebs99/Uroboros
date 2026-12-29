import { describe, expect, it } from "vitest";
import { pullFfmpegArgs, pullYtdlpArgs, streamFormatArgs, type PullPlan } from "./pullArgs.ts";

/** A stream's pull (docs/streams.md): yt-dlp writes MPEG-TS on stdout, ffmpeg makes fMP4 of it. */

const live: PullPlan = {
  quality: "1080",
  live: true,
  from: 0,
  offset: 0,
  copyAudio: true,
  videoCodec: "h264",
};
const onDemand: PullPlan = { ...live, quality: "720", live: false };
const av1: PullPlan = { ...onDemand, videoCodec: "av1" };
/** H.264 alone, SDR: what a stream takes when the browser decodes nothing else. */
const H264 = "bv*[vcodec~=?'^(avc1|h264)'][dynamic_range=SDR]";
const MATROSKA_INPUT = ["-format_whitelist", "matroska", "-protocol_whitelist", "pipe"];
const FRAGMENTED =
  "+frag_keyframe+delay_moov+empty_moov+default_base_moof+frag_discont+negative_cts_offsets+skip_trailer";
const INPUT = ["-format_whitelist", "mpegts", "-protocol_whitelist", "pipe"];

describe("pullYtdlpArgs", () => {
  it("pipes a live stream through yt-dlp's ffmpeg downloader, the tallest H.264 up to the height", () => {
    expect(pullYtdlpArgs(live)).toEqual([
      "--output",
      "-",
      "--downloader",
      "ffmpeg",
      "--no-playlist",
      "--no-progress",
      "--format",
      `${H264}+ba[audio_channels<=2]/${H264}+ba/b`,
      "--format-sort=res:1080,fps,vcodec,acodec:aac",
      "--downloader-args",
      "ffmpeg_i:-live_start_index -5",
    ]);
  });

  it("starts a live stream five segments behind its edge, so its first parts come at once", () => {
    // ffmpeg's own default is three: too little for a 6 s part and its next keyframe on Twitch.
    const args = pullYtdlpArgs(live);
    expect(args.slice(-2)).toEqual(["--downloader-args", "ffmpeg_i:-live_start_index -5"]);
    expect(pullYtdlpArgs(onDemand).join(" ")).not.toContain("live_start_index");
  });

  it("keeps a video on demand on its own timeline, from the start", () => {
    expect(pullYtdlpArgs(onDemand)).toEqual([
      "--output",
      "-",
      "--downloader",
      "ffmpeg",
      "--no-playlist",
      "--no-progress",
      "--format",
      `${H264}+ba[audio_channels<=2]/${H264}+ba/b`,
      "--format-sort=res:720,fps,vcodec,acodec:aac",
      "--downloader-args",
      "ffmpeg_o:-copyts -start_at_zero -muxdelay 0 -muxpreload 0 -f mpegts",
      "--downloader-args",
      "ffmpeg_i:-request_size 10485760",
    ]);
  });

  it("starts a video on demand's timeline at 0, whatever its source's clock says", () => {
    // A Twitch VOD's carries its broadcast's, 62 s in on one: every part was labeled that late.
    const sourceClock = pullYtdlpArgs(onDemand).find((a) => a.startsWith("ffmpeg_o:"));
    expect(sourceClock?.slice("ffmpeg_o:".length).split(" ")).toEqual(
      expect.arrayContaining(["-copyts", "-start_at_zero"]),
    );
    expect(pullYtdlpArgs(live).join(" ")).not.toContain("start_at_zero");
  });

  it("reads a video on demand in 10 MB requests, which YouTube doesn't hold to its bitrate", () => {
    // One open-ended request came at 5 Mbit/s, twice a 1080p60 video's bitrate; each 10 MB one
    // (what yt-dlp's own downloader asks for) at hundreds.
    const args = pullYtdlpArgs({ ...onDemand, quality: "audio" });
    expect(args).toContain("ffmpeg_i:-request_size 10485760");
    expect(pullYtdlpArgs(live).join(" ")).not.toContain("request_size");
  });

  it("takes the tallest video of the codecs a browser decodes, SDR, AV1 before VP9 before H.264", () => {
    // YouTube's H.264 stops at 1080p: its 1440p and 4K are AV1 or VP9 only. yt-dlp's own codec
    // order ranks AV1 over VP9 over H.264 at one height; HDR (10-bit AV1, vp09.02) is left out.
    const all = "bv*[vcodec~=?'^(avc1|h264|av01|vp0?9)'][dynamic_range=SDR]";
    expect(streamFormatArgs("best", ["vp9", "h264", "av1"])).toEqual([
      "--format",
      `${all}+ba[audio_channels<=2]/${all}+ba/b`,
      "--format-sort=res,fps,vcodec,acodec:aac",
    ]);
  });

  it("takes H.264 alone when that is all a browser decodes, whatever the height", () => {
    // `?`: a site's format whose codec yt-dlp doesn't know still counts, as before.
    expect(streamFormatArgs("best", ["h264"])).toEqual([
      "--format",
      `${H264}+ba[audio_channels<=2]/${H264}+ba/b`,
      "--format-sort=res,fps,vcodec,acodec:aac",
    ]);
  });

  it("pulls only the codec its probe picked, so a fresh extraction can't change the pipe", () => {
    const args = pullYtdlpArgs(av1);
    expect(args[args.indexOf("--format") + 1]).toBe(
      "bv*[vcodec~=?'^(av01)'][dynamic_range=SDR]+ba[audio_channels<=2]/bv*[vcodec~=?'^(av01)'][dynamic_range=SDR]+ba/b",
    );
  });

  it("has yt-dlp hand AV1 and VP9 over as Matroska, which MPEG-TS can't carry", () => {
    // One ffmpeg_o argument: a second would replace the first. yt-dlp puts it after its own -f.
    for (const videoCodec of ["av1", "vp9"] as const) {
      const args = pullYtdlpArgs({ ...onDemand, videoCodec });
      expect(args.filter((a) => a.startsWith("ffmpeg_o:"))).toEqual([
        "ffmpeg_o:-copyts -start_at_zero -muxdelay 0 -muxpreload 0 -f matroska",
      ]);
    }
    // H.264 stays MPEG-TS: a Twitch VOD's ADTS audio can't start a Matroska file.
    expect(pullYtdlpArgs(onDemand).join(" ")).not.toContain("matroska");
  });

  it("has yt-dlp hand audio alone over as MPEG-TS, not the m4a muxer, which can't stream", () => {
    // yt-dlp's ffmpeg picks the muxer from the format's extension: YouTube's AAC alone is m4a,
    // whose ipod muxer refuses a pipe ("muxer does not support non seekable output").
    const args = pullYtdlpArgs({ ...onDemand, quality: "audio" });
    expect(args.filter((a) => a.startsWith("ffmpeg_o:"))).toEqual([
      "ffmpeg_o:-copyts -start_at_zero -muxdelay 0 -muxpreload 0 -f mpegts",
    ]);
  });

  it("starts a later period part-way in", () => {
    expect(pullYtdlpArgs({ ...onDemand, from: 1800.25 }).slice(-2)).toEqual([
      "--download-sections",
      "*1800.25-inf",
    ]);
  });

  it("asks for any height the source offers, as a quality switch picks one", () => {
    // Twitch's 160p and YouTube's 1440p are heights a source offers like any other.
    expect(streamFormatArgs("1440", ["av1"])[2]).toBe(
      "--format-sort=res:1440,fps,vcodec,acodec:aac",
    );
    expect(streamFormatArgs("160", ["h264"])[2]).toBe(
      "--format-sort=res:160,fps,vcodec,acodec:aac",
    );
  });

  it("takes stereo audio where the site has it, as browsers play 5.1 downmixed anyway", () => {
    // YouTube's AAC 5.1 (itag 258) beat its stereo (140): ffmpeg then reads seconds of it before
    // writing anything, holding a stream's start back by 2 s.
    expect(streamFormatArgs("1080", ["h264"])[1]).toContain("+ba[audio_channels<=2]/");
    expect(streamFormatArgs("audio", ["h264"]).slice(0, 2)).toEqual([
      "--format",
      "ba[audio_channels<=2]/ba/b",
    ]);
  });

  it("takes the best audio alone for an audio stream", () => {
    const args = pullYtdlpArgs({ ...live, quality: "audio" });
    expect(args.slice(args.indexOf("--format"), args.indexOf("--format") + 3)).toEqual([
      "--format",
      "ba[audio_channels<=2]/ba/b",
      "--format-sort=acodec:aac",
    ]);
  });
});

describe("pullFfmpegArgs", () => {
  it("copies a live stream's H.264 and AAC into fragments that start at 0", () => {
    expect(pullFfmpegArgs(live)).toEqual([
      "-hide_banner",
      "-v",
      "error",
      ...INPUT,
      "-f",
      "mpegts",
      "-i",
      "pipe:0",
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      "-c:v",
      "copy",
      "-c:a",
      "copy",
      "-bsf:a",
      "aac_adtstoasc",
      "-avoid_negative_ts",
      "disabled",
      "-f",
      "mp4",
      "-movflags",
      FRAGMENTED,
      "-frag_duration",
      "900000",
      "-use_editlist",
      "0",
      "-fflags",
      "+bitexact",
      "-flags:v",
      "+bitexact",
      "-flags:a",
      "+bitexact",
      "pipe:1",
    ]);
  });

  it("continues a restarted live pull's timeline", () => {
    const args = pullFfmpegArgs({ ...live, offset: 600.5 });
    expect(
      args.slice(args.indexOf("-output_ts_offset"), args.indexOf("-output_ts_offset") + 2),
    ).toEqual(["-output_ts_offset", "600.5"]);
    expect(args.indexOf("-output_ts_offset")).toBeLessThan(args.indexOf("pipe:1"));
  });

  it("keeps a video on demand's own timestamps", () => {
    const args = pullFfmpegArgs(onDemand);
    expect(args.slice(0, 6)).toEqual([
      "-hide_banner",
      "-v",
      "error",
      "-copyts",
      ...INPUT.slice(0, 2),
    ]);
    expect(args).not.toContain("-output_ts_offset");
  });

  it("reads AV1 or VP9 as Matroska, its AAC copied as it is", () => {
    // Matroska's AAC isn't ADTS: aac_adtstoasc is for MPEG-TS's alone.
    const args = pullFfmpegArgs(av1);
    expect(args.slice(3, 12)).toEqual([
      "-copyts",
      ...MATROSKA_INPUT,
      "-f",
      "matroska",
      "-i",
      "pipe:0",
    ]);
    expect(args.slice(args.indexOf("-c:a"), args.indexOf("-c:a") + 2)).toEqual(["-c:a", "copy"]);
    expect(args.join(" ")).not.toContain("aac_adtstoasc");
    expect(pullFfmpegArgs(onDemand).join(" ")).toContain("aac_adtstoasc");
  });

  it("encodes audio that isn't AAC", () => {
    const args = pullFfmpegArgs({ ...live, copyAudio: false });
    expect(args.slice(args.indexOf("-c:a"), args.indexOf("-c:a") + 6)).toEqual([
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-ac",
      "2",
    ]);
    expect(args).not.toContain("aac_adtstoasc");
  });

  it("drops a video on demand's audio from before zero, ahead of reading its config", () => {
    // HE-AAC's priming starts 0.1 s before zero (Instagram's): written back as 0, it overlaps the
    // audio after it, and Chrome then shows no video until the next keyframe. aac_adtstoasc puts
    // the config on the first packet it sees, so it must see none that is dropped after it.
    const drop = "noise=drop=lt(pts\\,0)";
    const filter = (p: PullPlan) => {
      const args = pullFfmpegArgs(p);
      return args.includes("-bsf:a") ? args[args.indexOf("-bsf:a") + 1] : null;
    };
    expect(filter(av1)).toBe(drop);
    expect(filter(onDemand)).toBe(`${drop},aac_adtstoasc`);
    expect(filter({ ...onDemand, copyAudio: false })).toBe(drop);
    expect(filter({ ...onDemand, quality: "audio" })).toBe(`${drop},aac_adtstoasc`);
  });

  it("drops none of a live stream's audio, whose offset is added after the filters", () => {
    expect(pullFfmpegArgs(live).join(" ")).not.toContain("noise");
    expect(pullFfmpegArgs({ ...live, copyAudio: false, offset: 60 })).not.toContain("-bsf:a");
  });

  it("writes the init once the first packets are in, so copied AAC carries its config", () => {
    // aac_adtstoasc makes the AudioSpecificConfig from the first ADTS packet; an init written
    // before it has none, and browsers refuse to play the stream (Chrome: stream parsing failed).
    for (const quality of ["1080", "audio"] as const) {
      const args = pullFfmpegArgs({ ...live, quality });
      expect(args[args.indexOf("-movflags") + 1]).toContain("+delay_moov");
    }
  });

  it("cuts a video on demand's fragments every second as well as at keyframes", () => {
    // So a part's end shows as soon as its keyframe does, not one keyframe later.
    const args = pullFfmpegArgs(onDemand);
    expect(args[args.indexOf("-movflags") + 1]).toBe(FRAGMENTED);
    expect(args.slice(args.indexOf("-frag_duration"), args.indexOf("-frag_duration") + 2)).toEqual([
      "-frag_duration",
      "1000000",
    ]);
  });

  it("cuts a live stream's fragments under a second, its low-latency partial segments", () => {
    // Each fragment is listed as it comes (EXT-X-PART): under 0.9 s, every one stays inside the
    // playlist's 1 s part target, whatever the frame rate. Keyframes still cut too.
    for (const quality of ["1080", "audio"] as const) {
      const args = pullFfmpegArgs({ ...live, quality });
      expect(
        args.slice(args.indexOf("-frag_duration"), args.indexOf("-frag_duration") + 2),
      ).toEqual(["-frag_duration", "900000"]);
    }
    expect(pullFfmpegArgs(live)[pullFfmpegArgs(live).indexOf("-movflags") + 1]).toBe(FRAGMENTED);
  });

  it("makes 2 s fragments of an audio stream on demand", () => {
    const args = pullFfmpegArgs({ ...onDemand, quality: "audio" });
    expect(args).toEqual(expect.arrayContaining(["-map", "0:a:0", "-frag_duration", "2000000"]));
    expect(args).not.toContain("0:v:0");
    expect(args).not.toContain("-flags:v");
    expect(args[args.indexOf("-movflags") + 1]).toBe(FRAGMENTED.replace("+frag_keyframe", ""));
  });
});
