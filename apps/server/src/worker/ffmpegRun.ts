import { meaningfulLine, progressSeconds, spawnStream } from "@uroboros/ytdlp";
import type { WorkerDeps } from "./deps.ts";

/**
 * One run of the transcoder's ffmpeg that writes files (a hover preview, scrub previews' stills
 * and grids), as the `preview` job runs it.
 */

/** A binary's environment, when its config gives one. */
export const env = (e: Record<string, string> | undefined) => (e === undefined ? {} : { env: e });

/** A failed ffmpeg run: ffmpeg's reason, and whether it had encoded anything first. */
export class RunFailed extends Error {
  constructor(
    reason: string,
    readonly progressed: boolean,
  ) {
    super(reason);
  }
}

/** One ffmpeg run, writing its files to its outputs; RunFailed when it fails. */
export async function runFfmpeg(
  deps: WorkerDeps,
  args: string[],
  signal: AbortSignal,
): Promise<void> {
  const t = deps.transcoder;
  const proc = spawnStream({ binary: t.ffmpeg.binary, args, ...env(t.ffmpeg.env), signal });
  // The output goes to files; stdout carries an encode's progress lines (none for a copy), and an
  // unread pipe would block ffmpeg.
  let progressed = false;
  let pending = "";
  for await (const chunk of proc.stdout) {
    pending += chunk.toString("utf8");
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    progressed ||= lines.some((line) => (progressSeconds(line) ?? 0) > 0);
  }
  const exit = await proc.exited;
  if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new Error("aborted");
  if (exit.code !== 0 || exit.stopped) {
    throw new RunFailed(meaningfulLine(exit.stderrTail) || "ffmpeg failed", progressed);
  }
}
