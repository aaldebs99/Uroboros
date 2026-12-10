import { open } from "node:fs/promises";
import {
  indexMediaCaptions,
  MAX_CAPTION_BYTES,
  storeReader,
  type ReadCaptions,
} from "../library/captionIndex.ts";
import { contentTypeOf } from "../storage/contentType.ts";
import { subtitleKey } from "../storage/index.ts";
import type { WorkerDeps } from "./deps.ts";

/** yt-dlp's words when a subtitle could not be fetched (an HTTP 429 on YouTube's captions, say). */
export const SUBTITLE_FAILED = "Unable to download video subtitles";

/**
 * How a fetch's subtitles went: `fetched` with the video, `none` (none wanted, or the site refused
 * them for a reason other than a rate limit), `held`: a rate limit kept them back, and they are
 * fetched after the cooldown (docs/downloads.md "Rate limits"), or `later`: a shutdown cut them
 * short, and their job fetches them at once, telling nobody.
 */
export type SubtitleOutcome = "fetched" | "none" | "held" | "later";

/** A subtitle file a run wrote: the language it is stored under, and whether it is automatic. */
export interface FoundSubtitle {
  lang: string;
  path: string;
  automatic: boolean;
}

/** The start of a local file (at most `MAX_CAPTION_BYTES`), as text. */
async function readStart(path: string): Promise<string> {
  const handle = await open(path, "r");
  try {
    const length = Math.min((await handle.stat()).size, MAX_CAPTION_BYTES);
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(length), 0, length, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

/** Reads the files just stored from where yt-dlp wrote them, and any older one from the store. */
function localFirst(local: Map<string, string>, fallback: ReadCaptions): ReadCaptions {
  return (key) => {
    const path = local.get(key);
    return path === undefined ? fallback(key) : readStart(path);
  };
}

/**
 * Stores each subtitle file and records it (one per language and kind), then
 * reads the media's captions for search (docs/library.md "Search"). A subtitle that cannot be
 * stored or read is logged and skipped: the video itself is what was asked for, and the leader's
 * catch-up duty reads what waits.
 */
export async function storeSubtitles(
  deps: WorkerDeps,
  mediaId: string,
  found: readonly FoundSubtitle[],
) {
  const stored = new Map<string, string>();
  for (const sub of found) {
    try {
      const key = subtitleKey(mediaId, sub.lang);
      const { size } = await deps.store.put(key, sub.path, contentTypeOf("vtt"));
      await deps.db
        .insertInto("subtitles")
        .values({
          media_id: mediaId,
          lang: sub.lang,
          automatic: sub.automatic,
          storage_key: key,
          size_bytes: size,
        })
        .onConflict((oc) =>
          oc.columns(["media_id", "lang", "automatic"]).doUpdateSet({
            storage_key: key,
            size_bytes: size,
            indexed_at: null,
            index_failures: 0,
          }),
        )
        .execute();
      stored.set(key, sub.path);
    } catch (err) {
      deps.logger.warn({ err, mediaId, lang: sub.lang }, "storing a subtitle failed; skipping it");
    }
  }
  if (stored.size === 0) return;
  try {
    await indexMediaCaptions(deps, mediaId, localFirst(stored, storeReader(deps.store)));
  } catch (err) {
    deps.logger.warn({ err, mediaId }, "reading captions for search failed; the duty retries");
  }
}
