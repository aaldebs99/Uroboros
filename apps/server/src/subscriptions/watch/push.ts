import type { CheckSchedule } from "@uroboros/contract";
import type { Kysely } from "kysely";
import { ApiError } from "../../api/errors.ts";
import type { Database } from "../../db/schema.ts";

/**
 * Push from YouTube, a way to check (docs/automation.md#checks): which subscriptions may pick it,
 * and how a push or Check now asks for a full listing.
 */

/** The extractors of a YouTube source: a channel's videos', or a playlist's listing's. */
export const YOUTUBE_EXTRACTORS: readonly string[] = ["youtube", "youtubetab"];

interface Source {
  kind: "channel" | "playlist";
  extractor: string;
}

/**
 * Refuses push where it can't work (400), saying why: it is a YouTube channel's (the hub's topics
 * are channels), with a public URL for the hub to call back on.
 */
export function checkPush(
  schedule: CheckSchedule | undefined,
  src: Source,
  publicBaseUrl: string | null | undefined,
): void {
  if (schedule?.kind !== "websub") return;
  if (src.kind !== "channel" || !YOUTUBE_EXTRACTORS.includes(src.extractor)) {
    throw new ApiError("bad_request", "Push from YouTube works for YouTube channels only");
  }
  if (!publicBaseUrl) {
    throw new ApiError(
      "bad_request",
      "Push from YouTube needs UROBOROS_PUBLIC_BASE_URL, for YouTube's hub to call back on",
    );
  }
}

/** Has the subscription's next check list in full, whatever YouTube's feed shows (`listed_at`). */
export async function wantListing(db: Kysely<Database>, id: string): Promise<void> {
  await db.updateTable("subscriptions").set({ listed_at: null }).where("id", "=", id).execute();
}
