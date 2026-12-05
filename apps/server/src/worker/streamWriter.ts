import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ffprobe } from "@uroboros/ytdlp";
import { sql } from "kysely";
import type { StreamMode } from "../db/streamsSchema.ts";
import { notify } from "../db/notifications.ts";
import {
  dropPeriodsBefore,
  dropUnfinishedPieces,
  markOverLimit,
  sweepEvicted,
  sweepPieces,
} from "../streams/evict.ts";
import type { GrowingSegment, Piece } from "../streams/growingSegmenter.ts";
import { initKey, partialKey, segmentKey } from "../streams/keys.ts";
import { renditionFacts } from "../transcode/facts.ts";
import type { WorkerDeps } from "./deps.ts";
import { openScratch } from "./scratch.ts";
import { FencedError } from "./sessionWriter.ts";
import { retryStore } from "./storeRetry.ts";

/**
 * How a run of a stream's pull began: its first (`start`), a live pull started again on its
 * timeline (`restart`), a video on demand's jump (`jump`), or a video on demand going on where it
 * got to after a break (`resume`).
 */
export type RunKind = "start" | "restart" | "jump" | "resume";

/** The AAC profiles browsers know by their RFC 6381 strings: LC, HE and HE v2. */
const KNOWN_AAC = /^mp4a\.40\.(?:2|5|29)$/;

/**
 * AAC as a browser takes it: ffprobe names one whose profile it can't tell `mp4a.40.0`, which no
 * browser accepts; every AAC decoder plays it as `mp4a.40.2`.
 */
function aacNamed(codec: string | null, named: string | null): string | null {
  return codec === "aac" && (named === null || !KNOWN_AAC.test(named)) ? "mp4a.40.2" : named;
}

interface Current {
  period: number;
  initPeriod: number;
}

/** How a pull's writer keeps its parts (`StreamTimings`, streamPull.ts). */
export interface WriterOptions {
  /** How long a dropped part is kept for players still holding a playlist naming it. */
  graceMs: number;
  /** How long a write keeps trying against a store out of reach (storeRetry.ts). */
  storeRetryMs: number;
  /** Its first wait between tries. */
  storeRetryFirstMs: number;
  /** Stops a write's tries: the replica shutting down, or the job lost. */
  signal: AbortSignal;
}

/**
 * Stores a stream's parts for one pull (docs/streams.md): each write first checks the pull still
 * holds the stream's token, so one that lost it never writes over the next. A run's first part
 * opens its period (a new init stored only when its bytes changed); a live stream then drops what
 * its replay window can't keep, and every stream deletes the parts dropped a minute ago. A live
 * stream's parts are stored piece by piece too as they come, its low-latency partial segments,
 * each announced on `uroboros_streams` as a finished part is, so a player's held playlist request
 * hears of it at once.
 */
export class StreamWriter {
  readonly #deps: WorkerDeps;
  readonly #streamId: string;
  readonly #mode: StreamMode;
  readonly #token: string;
  readonly #o: WriterOptions;
  #nextN = 0;
  #nextPeriod = 0;
  #current: Current | null = null;
  #init: Buffer | null = null;
  #pending: { kind: RunKind; wanted: number } | null = null;
  /** A jump's period, whose first part drops the parts before it once it is listed. */
  #dropBefore: number | null = null;
  /** Where the stored parts end on the stream's timeline: all of them, and the current period's. */
  end = 0;
  periodEnd = 0;
  /** The start or jump the stored parts answer: a jump asked for since is still to be made. */
  answers: number | null = null;

  constructor(
    deps: WorkerDeps,
    stream: { id: string; mode: StreamMode },
    token: string,
    o: WriterOptions,
  ) {
    this.#deps = deps;
    this.#streamId = stream.id;
    this.#mode = stream.mode;
    this.#token = token;
    this.#o = o;
  }

  get hasPeriods(): boolean {
    return this.#current !== null;
  }

  /** Picks up where the stream's stored parts are: a pull after a requeue goes on from them. */
  async begin(): Promise<void> {
    const { db } = this.#deps;
    const latest = await db
      .selectFrom("stream_periods")
      .select(["period", "init_period", "start_s"])
      .where("stream_id", "=", this.#streamId)
      .orderBy("period", "desc")
      .limit(1)
      .executeTakeFirst();
    const asked = await db
      .selectFrom("stream_periods")
      .select("wanted_s")
      .where("stream_id", "=", this.#streamId)
      .where("wanted_s", "is not", null)
      .orderBy("period", "desc")
      .limit(1)
      .executeTakeFirst();
    this.answers = asked?.wanted_s ?? null;
    const span = await db
      .selectFrom("stream_segments")
      .select([
        sql<number | null>`max(n)`.as("last"),
        sql<number | null>`max(start_s + duration_s)`.as("end"),
        sql<
          number | null
        >`max(start_s + duration_s) FILTER (WHERE period = ${latest?.period ?? -1})`.as(
          "period_end",
        ),
      ])
      .where("stream_id", "=", this.#streamId)
      .executeTakeFirstOrThrow();
    this.#nextN = (span.last ?? -1) + 1;
    // A broken run's pieces of a part it never finished: this run fills that number again.
    await dropUnfinishedPieces(db, this.#deps.store, this.#streamId, this.#nextN);
    this.end = span.end ?? 0;
    if (latest === undefined) return;
    this.#nextPeriod = latest.period + 1;
    this.#current = { period: latest.period, initPeriod: latest.init_period };
    this.periodEnd = span.period_end ?? latest.start_s;
    this.#init = await this.#storedInit(latest.init_period);
  }

  /** A run begins, for the start or jump `wanted`: its first part decides its period. */
  startRun(kind: RunKind, wanted: number): void {
    this.#pending = { kind, wanted };
  }

  /**
   * Stores a live part's piece as it comes (`piece.segment`'s next part), listed before the part
   * is finished; a video on demand's parts are listed whole alone.
   */
  async piece(init: Buffer, piece: Piece): Promise<void> {
    if (this.#mode !== "live") return;
    await this.#fence();
    await this.#opened(init, piece.start, piece.bytes);
    // The part it is in takes the next number once finished.
    const n = this.#nextN;
    await this.#put(partialKey(this.#streamId, n, piece.part), piece.bytes);
    const row = {
      stream_id: this.#streamId,
      n,
      p: piece.part,
      duration_s: piece.duration,
      independent: piece.independent,
      size_bytes: piece.bytes.length,
    };
    // A run that lost the stream may have stored it a moment before this one took over.
    await this.#deps.db
      .insertInto("stream_partials")
      .values(row)
      .onConflict((oc) =>
        oc.columns(["stream_id", "n", "p"]).doUpdateSet({
          duration_s: row.duration_s,
          independent: row.independent,
          size_bytes: row.size_bytes,
          stored_at: sql<Date>`now()`,
        }),
      )
      .execute();
    await this.#announce({ stored: this.#streamId, n, p: piece.part });
  }

  /** Stores one finished part of the run, under `init`. */
  async part(init: Buffer, seg: GrowingSegment): Promise<void> {
    await this.#fence();
    await this.#opened(init, seg.start, seg.bytes);
    const current = this.#current as Current;
    const n = this.#nextN++;
    await this.#put(segmentKey(this.#streamId, n), seg.bytes);
    await this.#deps.db
      .insertInto("stream_segments")
      .values({
        stream_id: this.#streamId,
        n,
        period: current.period,
        start_s: seg.start,
        duration_s: seg.duration,
        size_bytes: seg.bytes.length,
      })
      .execute();
    if (this.#dropBefore !== null) {
      // Only now: until the jump's first part is listed, players go on with the period it left.
      await dropPeriodsBefore(this.#deps.db, this.#streamId, this.#dropBefore);
      this.#dropBefore = null;
    }
    await this.#deps.db
      .updateTable("streams")
      .set({
        target_seconds: sql<number>`greatest(target_seconds, ${Math.max(1, Math.ceil(seg.duration - 0.001))})`,
        state: sql`CASE WHEN state = 'starting' THEN 'running' ELSE state END`,
      })
      .where("id", "=", this.#streamId)
      .execute();
    this.end = Math.max(this.end, seg.start + seg.duration);
    this.periodEnd = seg.start + seg.duration;
    if (this.#mode === "live") await this.#announce({ stored: this.#streamId, n });
    await this.#evict();
  }

  /** A run's first part or piece opens its period, and learns the codecs of a new init. */
  async #opened(init: Buffer, startS: number, first: Buffer): Promise<void> {
    if (this.#pending !== null && (await this.#settlePeriod(this.#pending, init, startS))) {
      // Before anything is listed, so the master playlist never names codecs the parts don't carry.
      await this.#learnCodecs(init, first);
    }
  }

  /** Tells every replica a part or piece is stored: a held playlist request answers at once. */
  async #announce(stored: { stored: string; n: number; p?: number }): Promise<void> {
    try {
      await notify(this.#deps.db, "uroboros_streams", JSON.stringify(stored));
    } catch (err) {
      // A player's held request still looks on its own a moment later.
      this.#deps.logger.warn({ err, streamId: this.#streamId }, "could not announce a stored part");
    }
  }

  async #evict(): Promise<void> {
    if (this.#mode === "live") {
      await markOverLimit(this.#deps.db, this.#streamId, this.#deps.streams.replayBytes);
      await sweepPieces(this.#deps.db, this.#deps.store, this.#streamId, this.#o.graceMs);
    }
    await sweepEvicted(this.#deps.db, this.#deps.store, this.#streamId, this.#o.graceMs);
  }

  /**
   * Stores `bytes` at `key`, riding out a store out of reach for a while (storeRetry.ts): the run
   * waits, storing, which its watchdog doesn't count, rather than breaking and losing a part.
   */
  async #put(key: string, bytes: Buffer): Promise<void> {
    await retryStore(() => this.#deps.store.putBytes(key, bytes, "video/mp4"), {
      forMs: this.#o.storeRetryMs,
      firstWaitMs: this.#o.storeRetryFirstMs,
      signal: this.#o.signal,
      onRetry: (err, waitMs) => {
        this.#deps.logger.warn(
          { err, streamId: this.#streamId, key, waitMs },
          "storing a stream's part failed; trying again",
        );
      },
    });
  }

  /**
   * A video on demand resumed under the same init goes on in its period; else a new one opens.
   * True when a new init was stored.
   */
  async #settlePeriod(
    run: { kind: RunKind; wanted: number },
    init: Buffer,
    startS: number,
  ): Promise<boolean> {
    this.#pending = null;
    const same = this.#init !== null && this.#init.equals(init);
    if (run.kind === "resume" && same && this.#current !== null) return false;
    await this.#openPeriod(run, init, startS, same);
    return !same;
  }

  /**
   * What the parts really carry, from ffprobe on the init and the first part: the probe only
   * guessed (yt-dlp may not know a format's codec). A failure leaves the guess.
   */
  async #learnCodecs(init: Buffer, first: Buffer): Promise<void> {
    const scratch = await openScratch(this.#deps.workDir, `stream-${this.#streamId}`);
    try {
      const file = join(scratch.dir, "first.mp4");
      await writeFile(file, Buffer.concat([init, first]));
      const facts = renditionFacts(
        await ffprobe(file, {
          binary: this.#deps.ffprobe.binary,
          ...(this.#deps.ffprobe.env === undefined ? {} : { env: this.#deps.ffprobe.env }),
        }),
      );
      const codecs = [facts.video_codecs, aacNamed(facts.audio_codec, facts.audio_codecs)].filter(
        (c): c is string => c !== null,
      );
      if (codecs.length === 0) return;
      await this.#deps.db
        .updateTable("streams")
        .set({
          plan: sql`plan || ${JSON.stringify({ codecs, width: facts.width, height: facts.height, hasVideo: facts.video_codecs !== null })}::jsonb`,
        })
        .where("id", "=", this.#streamId)
        .execute();
    } catch (err) {
      this.#deps.logger.warn({ err, streamId: this.#streamId }, "could not read a stream's codecs");
    } finally {
      await scratch.dispose();
    }
  }

  async #openPeriod(
    run: { kind: RunKind; wanted: number },
    init: Buffer,
    startS: number,
    same: boolean,
  ): Promise<void> {
    const { kind } = run;
    const asked = kind === "start" || kind === "jump" ? run.wanted : null;
    const period = this.#nextPeriod++;
    const initPeriod = same && this.#current !== null ? this.#current.initPeriod : period;
    if (initPeriod === period) {
      await this.#put(initKey(this.#streamId, period), init);
    }
    await this.#deps.db
      .insertInto("stream_periods")
      .values({
        stream_id: this.#streamId,
        period,
        kind: kind === "resume" ? "restart" : kind,
        start_s: startS,
        first_n: this.#nextN,
        init_period: initPeriod,
        wanted_s: asked,
      })
      .execute();
    if (asked !== null) this.answers = asked;
    if (kind === "jump") this.#dropBefore = period;
    this.#current = { period, initPeriod };
    this.#init = init;
  }

  async #storedInit(period: number): Promise<Buffer | null> {
    try {
      const opened = await this.#deps.store.open(initKey(this.#streamId, period));
      return Buffer.from(await new Response(opened.body).arrayBuffer());
    } catch {
      return null;
    }
  }

  async #fence(): Promise<void> {
    const row = await this.#deps.db
      .selectFrom("stream_live")
      .select("run_id")
      .where("stream_id", "=", this.#streamId)
      .executeTakeFirst();
    if (row?.run_id !== this.#token) throw new FencedError("another pull has the stream");
  }
}
