import type { Kysely } from "kysely";
import type { Database } from "../src/db/schema.ts";
import type { StreamMode, StreamRowState } from "../src/db/streamsSchema.ts";
import type { MediaStore } from "../src/storage/index.ts";
import { initKey, segmentKey } from "../src/streams/keys.ts";
import type { StreamPlan } from "../src/streams/plan.ts";

/** Streams for tests (docs/streams.md): a pull with its periods and parts, and views of it. */

export const TEST_PLAN: StreamPlan = {
  hasVideo: true,
  copyAudio: true,
  codecs: ["avc1.4D401F", "mp4a.40.2"],
  width: 1280,
  height: 720,
  bandwidth: 3_500_000,
};

export interface SeedPeriod {
  period: number;
  kind?: "start" | "restart" | "jump";
  startS: number;
  firstN: number;
  initPeriod?: number;
  /** The start the period answers (stream_periods.wanted_s). */
  wantedS?: number;
}

export interface SeedPart {
  n: number;
  period: number;
  startS: number;
  durationS: number;
  evicted?: boolean;
}

let made = 0;

/** Stream `id`'s period `p`, with its own init stored unless it reuses another's. */
async function seedPeriod(db: Kysely<Database>, store: MediaStore, id: string, p: SeedPeriod) {
  const initPeriod = p.initPeriod ?? p.period;
  await db
    .insertInto("stream_periods")
    .values({
      stream_id: id,
      period: p.period,
      kind: p.kind ?? (p.period === 0 ? "start" : "restart"),
      start_s: p.startS,
      first_n: p.firstN,
      init_period: initPeriod,
      wanted_s: p.wantedS ?? null,
    })
    .execute();
  if (initPeriod === p.period) {
    await store.putBytes(
      initKey(id, p.period),
      Buffer.from(`init-${String(p.period)}`),
      "video/mp4",
    );
  }
}

/**
 * A stream in `state` with `periods` and `parts`, each part's file (and each period's own init)
 * stored as the bytes `init-P` or `seg-N`. Returns its id.
 */
export async function seedStream(
  db: Kysely<Database>,
  store: MediaStore,
  o: {
    mode: StreamMode;
    state?: StreamRowState;
    key?: string;
    duration?: number | null;
    periods?: SeedPeriod[];
    parts?: SeedPart[];
    plan?: StreamPlan;
    quality?: string;
    /** streams/offers.ts's Offers. */
    offers?: unknown;
  },
): Promise<string> {
  const n = ++made;
  const { id } = await db
    .insertInto("streams")
    .values({
      stream_key: o.key ?? `stream|test|${String(n)}|${String(Math.random())}`,
      mode: o.mode,
      quality: o.quality ?? "720",
      url: `https://video.example/${String(n)}`,
      extractor: "generic",
      video_id: String(n),
      title: `Stream ${String(n)}`,
      channel: "A channel",
      duration: o.duration ?? (o.mode === "live" ? null : 3600),
      info: JSON.stringify({ id: String(n), title: `Stream ${String(n)}` }),
      plan: JSON.stringify(o.plan ?? TEST_PLAN),
      ...(o.offers === undefined ? {} : { offers: JSON.stringify(o.offers) }),
      state: o.state ?? "running",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  for (const p of o.periods ?? []) await seedPeriod(db, store, id, p);
  for (const s of o.parts ?? []) {
    const bytes = Buffer.from(`seg-${String(s.n)}`);
    await store.putBytes(segmentKey(id, s.n), bytes, "video/mp4");
    await db
      .insertInto("stream_segments")
      .values({
        stream_id: id,
        n: s.n,
        period: s.period,
        start_s: s.startS,
        duration_s: s.durationS,
        size_bytes: bytes.length,
        evicted_at: s.evicted === true ? new Date() : null,
      })
      .execute();
  }
  return id;
}

/** Links `viewId` to `streamId`, as a probe does. */
export async function linkView(db: Kysely<Database>, viewId: string, streamId: string) {
  await db
    .updateTable("stream_views")
    .set({ state: "linked", stream_id: streamId })
    .where("id", "=", viewId)
    .execute();
}
