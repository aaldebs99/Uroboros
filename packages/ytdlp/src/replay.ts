import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A stream's probe answer, kept for its pull (docs/streams.md "How fast it starts"): yt-dlp loads
 * it with `--load-info-json` instead of extracting the link a second time, and again for each
 * jump, while its formats' signed URLs last.
 */
export interface StreamReplay {
  /** yt-dlp's answer, cut down to what downloading the formats it picked needs. */
  info: Record<string, unknown>;
  /** When to stop trusting it, in ms since the epoch. */
  until: number;
}

/** What downloading never needs, and makes an answer a hundred times the size. */
const HEAVY = [
  "formats",
  "requested_formats",
  "requested_downloads",
  "requested_subtitles",
  "thumbnails",
  "heatmap",
  "subtitles",
  "automatic_captions",
];

/** How long before its URLs' own expiry an answer stops being trusted. */
const MARGIN_S = 300;
/** How long an answer is trusted when its URLs don't say. */
const UNSAID_S = 1800;
/** How long an answer is trusted at most. */
const LONGEST_S = 21_600;

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A dict without cookies: yt-dlp adds the run's own from its `--cookies` file when it downloads. */
function withoutCookies(o: Json): Json {
  const { cookies: _cookies, http_headers: headers, ...rest } = o;
  if (!isObject(headers)) return rest;
  const kept = Object.fromEntries(
    Object.entries(headers).filter(([k]) => k.toLowerCase() !== "cookie"),
  );
  return { ...rest, http_headers: kept };
}

/** The formats yt-dlp picked: the merged ones, or the one its `format_id` names. */
function picked(raw: Json): Json[] {
  const merged = raw.requested_formats;
  if (Array.isArray(merged) && merged.length > 0) return merged.filter(isObject);
  const formats = Array.isArray(raw.formats) ? raw.formats.filter(isObject) : [];
  return formats.filter((f) => f.format_id === raw.format_id);
}

/** The soonest `expire` a format's URL carries, in seconds; null when none says. */
function expiry(formats: Json[]): number | null {
  let soonest: number | null = null;
  for (const f of formats) {
    if (typeof f.url !== "string") continue;
    let value: string | null;
    try {
      value = new URL(f.url).searchParams.get("expire");
    } catch {
      continue;
    }
    const at = value === null ? Number.NaN : Number(value);
    if (Number.isFinite(at)) soonest = soonest === null ? at : Math.min(soonest, at);
  }
  return soonest;
}

/**
 * yt-dlp's answer for a stream link, kept for its pull: the formats it picked, without the
 * lists downloading doesn't need or any cookie, and how long to trust it (the URLs' own expiry
 * less five minutes, else half an hour from extraction, at most six hours). Null without a picked
 * format (a scheduled stream) or an extraction time.
 */
export function streamReplay(raw: unknown): StreamReplay | null {
  if (!isObject(raw) || typeof raw.epoch !== "number") return null;
  const formats = picked(raw);
  if (formats.length === 0) return null;
  const kept = withoutCookies(
    Object.fromEntries(Object.entries(raw).filter(([k]) => !HEAVY.includes(k))),
  );
  const expires = expiry(formats);
  const until = Math.min(
    expires === null ? raw.epoch + UNSAID_S : expires - MARGIN_S,
    raw.epoch + LONGEST_S,
  );
  return { info: { ...kept, formats: formats.map(withoutCookies) }, until: until * 1000 };
}

/**
 * Runs `fn` with the answer in a private file (this user's only), for `--load-info-json`, and
 * removes it afterwards: its URLs are signed.
 */
export async function withInfoFile<T>(
  info: Record<string, unknown>,
  fn: (path: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "uroboros-info-"));
  try {
    const path = join(dir, "info.json");
    await writeFile(path, JSON.stringify(info), { mode: 0o600 });
    return await fn(path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
