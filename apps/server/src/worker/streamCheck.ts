import type { StreamVideoCodec } from "@uroboros/contract";
import { toDownloadError } from "../downloads/errors.ts";
import type { StreamCheckJob } from "../downloads/queues.ts";
import { type CheckFound, recordCheck } from "../streams/checks.ts";
import { pendingStream } from "../streams/link.ts";
import { isOffline } from "../streams/offline.ts";
import { allowedCodecs } from "../streams/plan.ts";
import {
  channelFromUrl,
  channelOf,
  type FoundChannel,
  linkChannel,
  probeTarget,
} from "../streamChannels/identity.ts";
import type { WorkerDeps } from "./deps.ts";
import { type Asked, askAndPlan } from "./streamAsk.ts";

/**
 * A pasted link's check before it is watched (docs/streams.md#checking-a-link): yt-dlp asked about
 * it, as a stream's probe asks, and what it is recorded with its channel and the pull it found.
 */

interface CheckToRun {
  id: string;
  user_id: string;
  url: string;
  quality: Parameters<typeof askAndPlan>[1]["quality"];
}

/** The channel a link names, as far as the link itself says. */
const fromLink = (url: string): FoundChannel | null => channelFromUrl(url)?.channel ?? null;

/** yt-dlp failed: a channel that isn't live is found offline, anything else failed. */
function failed(err: unknown, url: string): CheckFound {
  if (isOffline(err)) return { outcome: "offline", channel: fromLink(url) };
  const e = toDownloadError(err);
  return {
    outcome: "failed",
    channel: fromLink(url),
    error: { kind: e.kind, message: e.message, stderrTail: e.stderrTail },
  };
}

/**
 * What yt-dlp's answer makes the link. A live or scheduled stream's channel is its site's (Twitch,
 * YouTube, Kick), else the link itself, which plays it live; a video on demand's is its site's
 * alone.
 */
function found(asked: Asked, check: CheckToRun, target: string): CheckFound {
  const { info, replay, outcome } = asked;
  const facts = { title: info.title, thumbnailUrl: info.thumbnail };
  if (info.kind !== "video" || outcome.kind === "not_a_stream") {
    return { outcome: "not_a_stream", ...facts, channel: fromLink(check.url) };
  }
  const known = channelOf(info, check.url);
  const anyChannel = known ?? linkChannel(target, info.channel ?? info.uploader);
  switch (outcome.kind) {
    case "unsupported":
      return {
        outcome: "unsupported",
        ...facts,
        channel: anyChannel,
        error: { kind: "unsupported_stream", message: outcome.message },
      };
    case "upcoming":
      return { outcome: "upcoming", ...facts, releaseAt: outcome.releaseAt, channel: anyChannel };
    case "stream": {
      const live = outcome.mode === "live";
      return {
        outcome: live ? "live" : "on_demand",
        ...facts,
        channel: live ? anyChannel : known,
        pending: pendingStream(info, outcome.mode, outcome.plan, check.quality, target),
        replay,
      };
    }
  }
}

/**
 * Checks a person's pasted link (the `stream-check` job on the probe queue): a channel's page is
 * asked about at its live link, with their logins, for the codecs their browser decodes.
 */
export function streamCheckProcessor(deps: WorkerDeps) {
  return async (job: { data: StreamCheckJob }): Promise<void> => {
    const check = await deps.db
      .selectFrom("stream_checks")
      .select(["id", "user_id", "url", "quality", "video_codecs"])
      .where("id", "=", job.data.checkId)
      .where("outcome", "is", null)
      .executeTakeFirst();
    if (check === undefined) return;
    const target = probeTarget(check.url);
    let result: CheckFound;
    try {
      const asked = await askAndPlan(
        deps,
        { userId: check.user_id, url: target, quality: check.quality, log: { checkId: check.id } },
        allowedCodecs(check.video_codecs as StreamVideoCodec[]),
      );
      result = found(asked, check, target);
    } catch (err) {
      result = failed(err, check.url);
    }
    await recordCheck(deps.db, check.id, result);
  };
}
