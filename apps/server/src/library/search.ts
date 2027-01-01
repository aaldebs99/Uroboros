import type { SearchIn } from "@uroboros/contract";
import { sql, type Kysely, type RawBuilder, type Transaction } from "kysely";
import type { Database } from "../db/schema.ts";
import { ApiError } from "../api/errors.ts";
import { eff } from "./edits.ts";
import { likePattern } from "./searchTerms.ts";
import type { PictureQuery } from "../smartSearch/service.ts";
import { asVector } from "../smartSearch/vectors.ts";

/**
 * Library search (docs/library.md "Search"): every term a substring of one title (with its channel
 * and description), one chapter title, or one caption line run, found through the trigram indexes.
 */

/** Where a search matched: in words, the strongest first, then what a still shows. */
export const TIER = {
  title: 0,
  channel: 1,
  chapter: 2,
  captions: 3,
  description: 4,
  picture: 5,
} as const;
type Place = keyof typeof TIER;

/**
 * What a match in each place is worth; a media's rank is the sum over the places it matched in. A
 * title is worth more than every other place together, so it always comes first.
 */
export const POINTS: Record<Exclude<Place, "picture">, number> = {
  title: 2000,
  channel: 600,
  chapter: 400,
  captions: 250,
  description: 150,
};
/** A still's: from just close enough to the words to as close as it gets (`ModelSpec.closeness`). */
export const PICTURE_POINTS = { least: 100, best: 400 };
const places = Object.keys(TIER) as Place[];

/** The places `in` looks in: a title's match may need the channel's name beside it. */
const LOOKS_IN: Record<SearchIn, Place[]> = {
  title: ["title", "channel"],
  chapter: ["chapter"],
  captions: ["captions"],
  description: ["description"],
  picture: ["picture"],
};

/** A search's bound, so a broad one cannot hold a connection (the pool's bound is client-side). */
export const SEARCH_TIMEOUT_MS = 10_000;
const QUERY_CANCELED = "57014";

/** `expr` ILIKE every pattern: one predicate each, which a trigram index can serve (`ALL` cannot). */
const holdsAll = (expr: RawBuilder<unknown>, patterns: string[]) =>
  sql<boolean>`(${sql.join(
    patterns.map((p) => sql`${expr} ILIKE ${p}`),
    sql` AND `,
  )})`;

/**
 * The tiers of a video whose title, byline (`channel`) and description hold every term between
 * them, as rows (`tier`, `hit`): the title, else it and the channel together; and the description,
 * which also has the terms only it and the byline hold together.
 */
function detailTiers(
  title: RawBuilder<unknown>,
  channel: RawBuilder<unknown>,
  description: RawBuilder<unknown>,
  p: string[],
) {
  const t = sql`coalesce(${title}, '')`;
  const byline = sql`(${t} || E'\\n' || coalesce(${channel}, ''))`;
  return sql`(VALUES
    (${sql.lit(TIER.title)}, ${holdsAll(t, p)}),
    (${sql.lit(TIER.channel)}, NOT ${holdsAll(t, p)} AND ${holdsAll(byline, p)}),
    (${sql.lit(TIER.description)},
      ${holdsAll(sql`coalesce(${description}, '')`, p)} OR NOT ${holdsAll(byline, p)})
  ) AS d (tier, hit)`;
}

/** A media a search found: what it is worth, where it matched, and the still that did, if one. */
export interface HitsRow {
  media_id: string;
  points: number;
  tiers: number[];
  still: number | null;
  still_at: number | null;
}

/**
 * The owner's (`owned`) videos with a still close enough to what the search looks for, each with its
 * closest one: every still is compared, which a whole library's takes a few hundredths of a second
 * for, and is exact. Vectors are at length 1, so the product is the cosine; pgvector gives it
 * negated.
 */
function closestStills({ model, vector }: PictureQuery) {
  const { least, best } = model.closeness;
  const away = sql`(v.v <#> ${asVector(vector)}::halfvec)`;
  const share = sql`least(1, (-c.away - ${sql.lit(least)}) / ${sql.lit(best - least)})`;
  const { least: from, best: to } = PICTURE_POINTS;
  return sql`SELECT c.media_id, ${sql.lit(TIER.picture)} AS tier,
      round(${sql.lit(from)} + ${sql.lit(to - from)} * ${share})::integer AS points, c.still,
      c.at_s AS still_at
    FROM (
      SELECT DISTINCT ON (v.media_id) v.media_id, v.still, v.at_s, ${away} AS away
      FROM picture_vectors v
      WHERE v.model = ${model.id}
        AND (v.media_id IN (SELECT media_id FROM owned)) IS TRUE
        AND ${away} <= ${sql.lit(-least)}
      ORDER BY v.media_id, ${away}
    ) c`;
}

/**
 * The media of `ownerId`'s entries that hold every term, each with its points (`POINTS`) and every
 * tier it matched in, the strongest first: a derived table (`media_id`, `points`, `tiers`) to join.
 * With `within`, only that place counts. The matches are made first (materialised), through the
 * indexes, and only then kept to the owner's, so the planner never walks a whole library to filter
 * it; a place that doesn't count isn't searched at all.
 * A video the owner gave details of their own (docs/library.md#your-own-details) is matched on
 * those instead, outside the index: one person's edits are few.
 * With `pictures`, the videos with a still close enough to the words are found too, whatever their
 * words say, with that still (`still`, and `still_at`, its second).
 */
export function hitsTable(
  ownerId: string,
  terms: string[],
  { within, pictures }: { within?: SearchIn | undefined; pictures?: PictureQuery | null } = {},
): RawBuilder<HitsRow> {
  const p = terms.map(likePattern);
  const looked = within === undefined ? places : LOOKS_IN[within];
  const points = sql.join(
    Object.entries(POINTS).map(
      ([place, n]) => sql`WHEN ${sql.lit(TIER[place as Place])} THEN ${sql.lit(n)}`,
    ),
    sql` `,
  );
  const inWords = (cte: RawBuilder<unknown>) =>
    sql`SELECT media_id, tier, CASE tier ${points} END AS points, NULL::integer AS still,
      NULL::real AS still_at FROM ${cte}`;
  const parts = [
    looked.includes("title") || looked.includes("description") ? inWords(sql`meta`) : null,
    looked.includes("chapter") ? inWords(sql`chap`) : null,
    looked.includes("captions") ? inWords(sql`caps`) : null,
    looked.includes("picture") && pictures != null ? closestStills(pictures) : null,
  ].filter((part) => part !== null);
  // Only in the pictures, without smart search: nothing.
  if (parts.length === 0) parts.push(sql`${inWords(sql`meta`)} WHERE false`);
  const tiers = sql.join(looked.map((place) => sql.lit(TIER[place])));
  const owned = sql`(m.id IN (SELECT media_id FROM owned)) IS TRUE`;
  return sql`(
    WITH owned AS MATERIALIZED (
      SELECT DISTINCT media_id FROM library_entries WHERE user_id = ${ownerId}
    ),
    edited AS MATERIALIZED (
      SELECT * FROM media_edits
      WHERE user_id = ${ownerId} AND (media_id IN (SELECT media_id FROM owned)) IS TRUE
    ),
    meta AS MATERIALIZED (
      SELECT m.id AS media_id, d.tier
      FROM media m CROSS JOIN LATERAL ${detailTiers(
        sql`m.title`,
        sql`coalesce(m.channel, m.uploader)`,
        sql`m.description`,
        p,
      )}
      WHERE d.hit AND ${holdsAll(sql`media_search_text(m.title, m.channel, m.uploader, m.description)`, p)}
        AND ${owned}
        AND (m.id IN (SELECT media_id FROM edited)) IS NOT TRUE
      UNION ALL
      SELECT m.id AS media_id, d.tier
      FROM edited ed JOIN media m ON m.id = ed.media_id
        CROSS JOIN LATERAL ${detailTiers(eff.title, eff.channelName, eff.description, p)}
      WHERE d.hit AND ${holdsAll(sql`media_search_text(${eff.title}, ${eff.channel}, m.uploader, ${eff.description})`, p)}
    ),
    chap AS MATERIALIZED (
      SELECT m.id AS media_id, ${sql.lit(TIER.chapter)} AS tier
      FROM media m
      WHERE m.chapters <> '[]'::jsonb
        AND ${holdsAll(sql`media_chapter_text(m.chapters)`, p)}
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(m.chapters) c WHERE ${holdsAll(sql`(c ->> 'title')`, p)}
        )
        AND ${owned}
    ),
    caps AS MATERIALIZED (
      SELECT DISTINCT s.media_id, ${sql.lit(TIER.captions)} AS tier
      FROM caption_segments s
      WHERE ${holdsAll(sql`s.text`, p)}
        AND (s.media_id IN (SELECT media_id FROM owned)) IS TRUE
    )
    SELECT media_id, sum(points)::integer AS points,
      array_agg(tier ORDER BY points DESC, tier)::integer[] AS tiers,
      max(still) AS still, max(still_at) AS still_at
    FROM (${sql.join(parts, sql` UNION ALL `)}) u
    WHERE tier IN (${tiers})
    GROUP BY media_id
  )`;
}

/**
 * Searches running on this replica at once. Each holds a pooled connection for up to its bound,
 * and the pool also serves the job consumers, so one past this is refused at once.
 */
export const MAX_CONCURRENT_SEARCHES = 4;
let running = 0;

/**
 * Runs `fn` in a transaction bounded by `statement_timeout`; a search cut short is 503
 * `unavailable`, asking for more specific words, and so is one while `maxConcurrent` others run.
 */
export async function underSearchTimeout<T>(
  db: Kysely<Database>,
  fn: (tx: Transaction<Database>) => Promise<T>,
  opts: { timeoutMs?: number; maxConcurrent?: number } = {},
): Promise<T> {
  if (running >= (opts.maxConcurrent ?? MAX_CONCURRENT_SEARCHES)) {
    throw new ApiError("unavailable", "too many searches at once; try again in a moment");
  }
  running++;
  const ms = Math.max(1, Math.floor(opts.timeoutMs ?? SEARCH_TIMEOUT_MS));
  try {
    return await db.transaction().execute(async (tx) => {
      await sql`SET LOCAL statement_timeout = ${sql.raw(String(ms))}`.execute(tx);
      return fn(tx);
    });
  } catch (err) {
    if ((err as { code?: string }).code === QUERY_CANCELED) {
      throw new ApiError("unavailable", "the search took too long; try more specific words");
    }
    throw err;
  } finally {
    running--;
  }
}
