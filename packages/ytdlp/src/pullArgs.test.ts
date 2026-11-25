import { describe, expect, it } from "vitest";
import { pullFfmpegArgs, pullYtdlpArgs, type PullPlan } from "./pullArgs.ts";

/** A stream's pull (docs/streams.md): yt-dlp writes MPEG-TS on stdout, ffmpeg makes fMP4 of it. */

const live: PullPlan = { quality: "1080", live: true, from: 0, offset: 0, copyAudio: true };
const onDemand: PullPlan = { ...live, quality: "720", live: false };
const FRAGMENTED =
  "+frag_keyframe+empty_moov+default_base_moof+frag_discont+negative_cts_offsets+skip_trailer";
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
      "bv*+ba/b",
      "--format-sort=res:1080,vcodec:h264,acodec:aac",
    ]);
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
      "bv*+ba/b",
      "--format-sort=res:720,vcodec:h264,acodec:aac",
      "--downloader-args",
      "ffmpeg_o:-copyts -muxdelay 0 -muxpreload 0",
    ]);
  });

  it("starts a later period part-way in", () => {
    expect(pullYtdlpArgs({ ...onDemand, from: 1800.25 }).slice(-2)).toEqual([
      "--download-sections",
      "*1800.25-inf",
    ]);
  });

  it("takes the best audio alone for an audio stream", () => {
    const args = pullYtdlpArgs({ ...live, quality: "audio" });
    expect(args.slice(args.indexOf("--format"), args.indexOf("--format") + 3)).toEqual([
      "--format",
      "ba/b",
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

  it("makes 2 s fragments of an audio stream", () => {
    const args = pullFfmpegArgs({ ...live, quality: "audio" });
    expect(args).toEqual(expect.arrayContaining(["-map", "0:a:0", "-frag_duration", "2000000"]));
    expect(args).not.toContain("0:v:0");
    expect(args).not.toContain("-flags:v");
    expect(args[args.indexOf("-movflags") + 1]).toBe(FRAGMENTED.replace("+frag_keyframe", ""));
  });
});
