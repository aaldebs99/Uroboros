import { describe, expect, it } from "vitest";
import { pullFfmpegArgs, pullYtdlpArgs, streamFormatArgs, type PullPlan } from "./pullArgs.ts";

/** A stream's pull (docs/streams.md): yt-dlp writes MPEG-TS on stdout, ffmpeg makes fMP4 of it. */

const live: PullPlan = { quality: "1080", live: true, from: 0, offset: 0, copyAudio: true };
const onDemand: PullPlan = { ...live, quality: "720", live: false };
const FRAGMENTED =
  "+frag_keyframe+delay_moov+empty_moov+default_base_moof+frag_discont+negative_cts_offsets+skip_trailer";
const INPUT = ["-format_whitelist", "mpegts", "-protocol_whitelist", "pipe"];

describe("pullYtdlpArgs", () => {
  it("pipes a live stream through yt-dlp's ffmpeg downloader, best H.264 and AAC up to the height", () => {
    expect(pullYtdlpArgs(live)).toEqual([
      "--output",
      "-",
      "--downloader",
      "ffmpeg",
      "--no-playlist",
      "--no-progress",
      "--format",
      "bv*+ba[audio_channels<=2]/bv*+ba/b",
      "--format-sort=vcodec:h264,res:1080,acodec:aac",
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
      "bv*+ba[audio_channels<=2]/bv*+ba/b",
      "--format-sort=vcodec:h264,res:720,acodec:aac",
      "--downloader-args",
      "ffmpeg_o:-copyts -start_at_zero -muxdelay 0 -muxpreload 0",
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

  it("takes the best H.264 there is for the best quality, whatever its height", () => {
    // H.264 first: a 1440p H.264 variant wins, a 4K VP9 one (never copied) doesn't.
    expect(pullYtdlpArgs({ ...live, quality: "best" }).slice(6, 9)).toEqual([
      "--format",
      "bv*+ba[audio_channels<=2]/bv*+ba/b",
      "--format-sort=vcodec:h264,res,acodec:aac",
    ]);
  });

  it("starts a later period part-way in", () => {
    expect(pullYtdlpArgs({ ...onDemand, from: 1800.25 }).slice(-2)).toEqual([
      "--download-sections",
      "*1800.25-inf",
    ]);
  });

  it("takes stereo audio where the site has it, as browsers play 5.1 downmixed anyway", () => {
    // YouTube's AAC 5.1 (itag 258) beat its stereo (140): ffmpeg then reads seconds of it before
    // writing anything, holding a stream's start back by 2 s.
    expect(streamFormatArgs("1080").slice(0, 2)).toEqual([
      "--format",
      "bv*+ba[audio_channels<=2]/bv*+ba/b",
    ]);
    expect(streamFormatArgs("audio").slice(0, 2)).toEqual([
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
    // A live stream's stay at keyframes: its timeline mends whole fragments.
    expect(pullFfmpegArgs(live)).not.toContain("-frag_duration");
  });

  it("makes 2 s fragments of an audio stream", () => {
    const args = pullFfmpegArgs({ ...live, quality: "audio" });
    expect(args).toEqual(expect.arrayContaining(["-map", "0:a:0", "-frag_duration", "2000000"]));
    expect(args).not.toContain("0:v:0");
    expect(args).not.toContain("-flags:v");
    expect(args[args.indexOf("-movflags") + 1]).toBe(FRAGMENTED.replace("+frag_keyframe", ""));
  });
});
