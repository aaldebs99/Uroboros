import type { Kysely } from "kysely";
import type { Logger } from "pino";
import type { PgBus } from "../db/notifications.ts";
import type { Database } from "../db/schema.ts";

/**
 * A live stream's stored parts and pieces, heard on `uroboros_streams` from whichever replica pulls
 * it (docs/streams.md "Low latency"): a player's held playlist request answers the moment the part
 * or piece it asked for is stored. The pull's writer says so (`{stored, n, p?}`); jumps go on the
 * same channel (`{jumped}`), which this ignores.
 */

/** A part (`p` unset) or piece stored. */
export interface Stored {
  stored: string;
  n: number;
  p?: number;
}

export interface StreamBus {
  /** Settles once the replica's listener is in place. */
  ready: Promise<void>;
  /** Listens to every stored part and piece; returns the unsubscribe. */
  on(listener: (m: Stored) => void): () => void;
  close(): void;
}

const isStored = (m: unknown): m is Stored =>
  typeof m === "object" &&
  m !== null &&
  typeof (m as Stored).stored === "string" &&
  typeof (m as Stored).n === "number";

/** The replica's listener's `uroboros_streams`, its stored parts and pieces fanned out. */
export function createStreamBus(bus: PgBus, logger: Logger): StreamBus {
  const listeners = new Set<(m: Stored) => void>();
  const off = bus.on("uroboros_streams", (text) => {
    let m: unknown;
    try {
      m = JSON.parse(text);
    } catch (err) {
      logger.warn({ err }, "ignoring a malformed stream message");
      return;
    }
    if (!isStored(m)) return;
    for (const listener of [...listeners]) listener(m);
  });
  return {
    ready: bus.ready,
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      off();
      listeners.clear();
    },
  };
}

export interface WaitForStoredOptions {
  db: Kysely<Database>;
  /** Without one (`gen`, some tests) it only looks. */
  bus: StreamBus | undefined;
  streamId: string;
  /** The part asked for (`_HLS_msn`), and its piece (`_HLS_part`; null: the whole part). */
  msn: number;
  part: number | null;
  timeoutMs: number;
  /** How often it looks for itself, should a message be lost (the listener reconnecting). */
  pollMs?: number;
  signal?: AbortSignal;
}

/**
 * Whether what was asked for is there: the piece (or a later one of that part), or the whole part
 * when no piece was asked for, or anything of a later part (the part asked for is behind it).
 */
async function isThere(o: WaitForStoredOptions): Promise<boolean> {
  const later = await o.db
    .selectFrom("stream_partials")
    .select("n")
    .where("stream_id", "=", o.streamId)
    .where((eb) =>
      o.part === null
        ? eb("n", ">", o.msn)
        : eb.or([eb("n", ">", o.msn), eb.and([eb("n", "=", o.msn), eb("p", ">=", o.part)])]),
    )
    .limit(1)
    .executeTakeFirst();
  if (later !== undefined) return true;
  const part = await o.db
    .selectFrom("stream_segments")
    .select("n")
    .where("stream_id", "=", o.streamId)
    .where("n", o.part === null ? ">=" : ">", o.msn)
    .limit(1)
    .executeTakeFirst();
  return part !== undefined;
}

/** A failed look (the database away) counts as not there yet, never as a rejection. */
const looks = (o: WaitForStoredOptions) => isThere(o).catch(() => false);

/** Whether a message says what was asked for, or something after it, is stored. */
const answers = (o: WaitForStoredOptions, m: Stored): boolean =>
  m.stored === o.streamId &&
  (m.n > o.msn || (m.n === o.msn && (o.part === null ? m.p === undefined : (m.p ?? 0) >= o.part)));

/**
 * Waits until the part or piece a held playlist request asked for is stored: at once if it is,
 * else as soon as the pull's replica says so or a look finds it. False on the timeout or when the
 * request goes away. Holds no database connection while it waits.
 */
export async function waitForStored(o: WaitForStoredOptions): Promise<boolean> {
  if (await looks(o)) return true;
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      off();
      clearTimeout(timer);
      clearInterval(poll);
      o.signal?.removeEventListener("abort", onAbort);
      resolve(ok);
    };
    const onAbort = () => {
      finish(false);
    };
    const look = () => {
      void looks(o).then((there) => {
        if (there) finish(true);
      });
    };
    // Listening first, then looking: a message between the two is not lost.
    const off =
      o.bus?.on((m) => {
        if (answers(o, m)) finish(true);
      }) ?? (() => undefined);
    const timer = setTimeout(() => {
      finish(false);
    }, o.timeoutMs);
    const poll = setInterval(() => {
      if (!done) look();
    }, o.pollMs ?? 500);
    o.signal?.addEventListener("abort", onAbort, { once: true });
    if (o.signal?.aborted === true) finish(false);
    look();
  });
}
