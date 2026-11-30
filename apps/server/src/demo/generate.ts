import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { ffprobe } from "@uroboros/ytdlp";
import { renditionFacts } from "../transcode/facts.ts";
import {
  ADMIN_DISPLAY_NAME,
  PREVIEW_PLAYLIST,
  UPLOAD,
  VIDEOS,
  WATCH_CHAPTERS,
  channelOf,
} from "./catalog.ts";
import type { DemoAssets, DemoFile } from "./seedTypes.ts";

const run = promisify(execFile);

/**
 * The demo seed's files (`mise run screenshots`), made with ffmpeg: each sample video's art (its
 * title on its channel's gradient), the video itself as that art held for its whole length at one
 * frame a second (VP9 and Opus in WebM, which the screenshots' Chromium plays), quiet MP3 or Opus
 * files for the music and talk channels, the paste preview's small thumbnails and the watch
 * video's subtitles.
 */

const LINE = 20;
const MAX_LINES = 3;

/** `title` broken into lines of at most about 20 characters, three at most. */
export function wrapTitle(title: string): string {
  const lines: string[] = [];
  for (const word of title.split(/\s+/).filter((w) => w !== "")) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= LINE)
      lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  if (lines.length <= MAX_LINES) return lines.join("\n");
  return [...lines.slice(0, MAX_LINES - 1), `${lines[MAX_LINES - 1] ?? ""}…`].join("\n");
}

/**
 * A diagonal gradient from `colors[0]` at the top left to `colors[1]` at the bottom right, as a
 * filter over a black frame. Computed per pixel (`geq`): ffmpeg's own gradients source draws
 * differently on every run, which would change every screenshot showing a thumbnail.
 */
function gradient(colors: readonly [string, string]): string {
  const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const from = rgb(colors[0]);
  const to = rgb(colors[1]);
  const channel = (name: string, i: number) =>
    `${name}='${String(from[i])}+(${String(to[i])}-${String(from[i])})*(X/W+Y/H)/2'`;
  return `format=rgb24,geq=${channel("r", 0)}:${channel("g", 1)}:${channel("b", 2)}`;
}

export interface ArtSpec {
  colors: readonly [string, string];
  /** `<width>x<height>`. */
  size: string;
  font: string;
  titleFile: string;
  channelFile: string;
  out: string;
}

/** One JPEG frame: the gradient, the channel's name small at the top, the title large below. */
export function artArgs(a: ArtSpec): string[] {
  const [w, h] = a.size.split("x").map(Number);
  const scale = (w ?? 1280) / 1280;
  const px = (n: number) => String(Math.round(n * scale));
  const text = (file: string, size: number, color: string, x: number, y: string) =>
    `drawtext=fontfile=${a.font}:textfile=${file}:fontsize=${px(size)}:fontcolor=${color}` +
    `:line_spacing=${px(14)}:x=${px(x)}:y=${y}`;
  const vf = [
    gradient(a.colors),
    text(a.channelFile, 30, "white@0.75", 90, px(80)),
    text(a.titleFile, 84, "white", 88, `h-th-${px(104)}`),
  ].join(",");
  return [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=black:s=${String(w)}x${String(h)}:d=1`,
    "-vf",
    vf,
    "-frames:v",
    "1",
    "-q:v",
    "3",
    a.out,
  ];
}

export interface FrameSpec {
  colors: readonly [string, string];
  font: string;
  channelFile: string;
  out: string;
}

/**
 * A video's picture: the channel's gradient with its name above the middle, where the player's
 * play button sits. The thumbnail carries the title; the player shows the title over the picture,
 * so the picture doesn't repeat it.
 */
export function frameArgs(f: FrameSpec): string[] {
  const name =
    `drawtext=fontfile=${f.font}:textfile=${f.channelFile}:fontsize=44:fontcolor=white@0.55` +
    ":x=(w-tw)/2:y=(h-th)/2-150";
  return [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=1280x720:d=1",
    "-vf",
    `${gradient(f.colors)},${name}`,
    "-frames:v",
    "1",
    "-q:v",
    "3",
    f.out,
  ];
}

/** The art held for `duration` seconds at one frame a second, with silence. */
export function videoArgs(art: string, duration: number, out: string): string[] {
  return [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-loop",
    "1",
    "-framerate",
    "1",
    "-i",
    art,
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=48000:cl=stereo",
    "-t",
    String(duration),
    "-vf",
    "scale=1280:720,format=yuv420p",
    "-c:v",
    "libvpx-vp9",
    "-deadline",
    "realtime",
    "-cpu-used",
    "8",
    // One thread: libvpx's threaded encode differs from run to run, and so would the frame.
    "-threads",
    "1",
    "-b:v",
    "0",
    "-crf",
    "45",
    "-g",
    "600",
    "-c:a",
    "libopus",
    "-b:a",
    "24k",
    out,
  ];
}

/** `duration` seconds of silence in MP3 or Opus. */
export function audioArgs(duration: number, format: "mp3" | "opus", out: string): string[] {
  const codec =
    format === "mp3" ? ["-c:a", "libmp3lame", "-b:a", "32k"] : ["-c:a", "libopus", "-b:a", "16k"];
  return [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=48000:cl=mono",
    "-t",
    String(duration),
    ...(format === "mp3" ? ["-ar", "22050"] : []),
    ...codec,
    out,
  ];
}

const stamp = (s: number) => {
  const ms = Math.round(s * 1000);
  const hh = String(Math.floor(ms / 3_600_000)).padStart(2, "0");
  const mm = String(Math.floor(ms / 60_000) % 60).padStart(2, "0");
  const ss = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}.${String(ms % 1000).padStart(3, "0")}`;
};

/** The watch video's English subtitles: a few lines at the start of each chapter. */
export function watchSubtitles(): string {
  const lines = [
    "Three of Jupiter's moons move in step.",
    "Every time Ganymede goes around once,",
    "Europa goes around twice, and Io four times.",
  ];
  const cues = WATCH_CHAPTERS.flatMap((c) =>
    lines.map((line, i) => ({
      start: c.start + i * 4,
      end: c.start + i * 4 + 3.5,
      text: i === 0 ? c.title : line,
    })),
  );
  return `WEBVTT\n\n${cues.map((c) => `${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}`).join("\n\n")}\n`;
}

export interface GenerateOptions {
  /** Where the files go; the caller removes it. */
  dir: string;
  /** A TrueType font for the art's text. */
  font: string;
  ffmpeg: string;
  ffprobe: string;
}

interface Job {
  id: string;
  title: string;
  channel: string;
  colors: readonly [string, string];
  duration: number;
  format: "webm" | "mp3" | "opus";
}

const jobs = (): Job[] => [
  ...VIDEOS.map((v) => {
    const c = channelOf(v.channelId);
    const format = c.kind === "video" ? "webm" : c.kind === "music" ? "mp3" : "opus";
    return {
      id: v.id,
      title: v.title,
      channel: c.name,
      colors: c.colors,
      duration: v.duration,
      format,
    } as const;
  }),
  {
    id: UPLOAD.id,
    title: UPLOAD.title,
    channel: ADMIN_DISPLAY_NAME,
    colors: UPLOAD.colors,
    duration: UPLOAD.duration,
    format: "webm",
  },
];

async function art(
  o: GenerateOptions,
  job: Pick<Job, "id" | "title" | "channel" | "colors">,
  size: string,
  name: string,
): Promise<string> {
  const titleFile = join(o.dir, `${name}.title.txt`);
  const channelFile = join(o.dir, `${name}.channel.txt`);
  await writeFile(titleFile, wrapTitle(job.title));
  await writeFile(channelFile, job.channel.toUpperCase());
  const out = join(o.dir, `${name}.jpg`);
  await run(
    o.ffmpeg,
    artArgs({ colors: job.colors, size, font: o.font, titleFile, channelFile, out }),
  );
  return out;
}

async function media(o: GenerateOptions, job: Job): Promise<DemoFile> {
  const path = join(o.dir, `${job.id}.${job.format}`);
  let args: string[];
  if (job.format === "webm") {
    const frame = join(o.dir, `${job.id}.frame.jpg`);
    const channelFile = join(o.dir, `${job.id}.channel.txt`);
    await run(o.ffmpeg, frameArgs({ colors: job.colors, font: o.font, channelFile, out: frame }));
    args = videoArgs(frame, job.duration, path);
  } else {
    args = audioArgs(job.duration, job.format, path);
  }
  await run(o.ffmpeg, args, { maxBuffer: 16 * 1024 * 1024 });
  const facts = renditionFacts(await ffprobe(path, { binary: o.ffprobe }));
  return { path, ext: job.format, facts };
}

/** Runs `work` over `items`, `limit` at a time. */
async function pool<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  };
  await Promise.all(Array.from({ length: limit }, worker));
}

/** Makes every file the seed stores; takes a minute or two. */
export async function generateAssets(o: GenerateOptions): Promise<DemoAssets> {
  const files = new Map<string, DemoFile>();
  const thumbnails = new Map<string, string>();
  await pool(jobs(), 4, async (job) => {
    thumbnails.set(job.id, await art(o, job, "1280x720", job.id));
    files.set(job.id, await media(o, job));
  });
  const previewThumbnails = new Map<string, string>();
  const channel = channelOf(PREVIEW_PLAYLIST.channelId);
  await pool(PREVIEW_PLAYLIST.entries, 4, async (e) => {
    const path = await art(
      o,
      { id: e.id, title: e.title, channel: channel.name, colors: channel.colors },
      "480x270",
      `preview-${e.id}`,
    );
    previewThumbnails.set(
      e.id,
      `data:image/jpeg;base64,${(await readFile(path)).toString("base64")}`,
    );
  });
  const subtitles = join(o.dir, "watch.en.vtt");
  await writeFile(subtitles, watchSubtitles());
  return { media: files, thumbnails, subtitles, previewThumbnails };
}
