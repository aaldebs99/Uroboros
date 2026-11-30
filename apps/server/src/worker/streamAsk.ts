import type { StreamQuality, StreamVideoCodec } from "@uroboros/contract";
import { probe, type ProbeResult, streamReplay, type StreamReplay } from "@uroboros/ytdlp";
import { planStream, type StreamOutcome, videoCodecOf } from "../streams/plan.ts";
import type { WorkerDeps } from "./deps.ts";
import { withLoginsOf } from "./logins.ts";
import { ytdlpOptions } from "./probe.ts";

/**
 * Asking yt-dlp about a stream link (docs/streams.md), for a person's view of it or their check of
 * it before watching: with their saved logins, for the video codecs their browser decodes.
 */

export interface StreamAsk {
  userId: string;
  url: string;
  quality: StreamQuality;
  /** Logged with the answer: the view or check it was for. */
  log: Record<string, string>;
  /** A background check, asked often: its answers are logged at debug. */
  quiet?: boolean;
}

export interface Asked {
  info: ProbeResult;
  /** yt-dlp's answer kept for the pull, when it picked formats. */
  replay: StreamReplay | null;
  outcome: StreamOutcome;
}

/** The link's probe, picking formats as a stream would; yt-dlp's failure is thrown. */
export async function askStream(
  deps: WorkerDeps,
  a: StreamAsk,
  videoCodecs: readonly StreamVideoCodec[],
): Promise<Omit<Asked, "outcome">> {
  const began = Date.now();
  let replay: StreamReplay | null = null;
  try {
    const info = await probe(a.url, {
      ...ytdlpOptions(await withLoginsOf(deps, a.userId)),
      stream: { quality: a.quality, videoCodecs },
      onAnswer: (raw) => {
        replay = streamReplay(raw);
      },
    });
    const log = a.quiet === true ? deps.logger.debug : deps.logger.info;
    log.call(deps.logger, { ...a.log, ms: Date.now() - began }, "a stream's probe answered");
    return { info, replay };
  } catch (err) {
    const log = a.quiet === true ? deps.logger.debug : deps.logger.info;
    log.call(deps.logger, { err, ...a.log }, "a stream's probe failed");
    throw err;
  }
}

/**
 * The link probed and decided. A live stream is H.264, shared by everyone at its quality whatever
 * their browsers decode and pulled over MPEG-TS, which carries nothing else: one that picked AV1 or
 * VP9 is asked again for H.264 alone. yt-dlp's failure is thrown.
 */
export async function askAndPlan(
  deps: WorkerDeps,
  a: StreamAsk,
  allowed: readonly StreamVideoCodec[],
): Promise<Asked> {
  const first = await askStream(deps, a, allowed);
  const outcome = planStream(first.info, a.quality, allowed);
  const otherLive =
    outcome.kind === "stream" &&
    outcome.mode === "live" &&
    (videoCodecOf(outcome.plan.codecs) ?? "h264") !== "h264";
  if (!otherLive) return { ...first, outcome };
  const again = await askStream(deps, a, ["h264"]);
  return { ...again, outcome: planStream(again.info, a.quality, ["h264"]) };
}
