import type { SearchHit, SearchHitSource, SearchMatch, SearchStill } from "@uroboros/contract";
import { sql, type Kysely, type RawBuilder } from "kysely";
import type { Database } from "../db/schema.ts";
import { eff } from "./edits.ts";
import { TIER } from "./search.ts";
import { likePattern } from "./searchTerms.ts";
import { marked, snippet, startAt } from "./snippet.ts";

/**
 * Where each of a search page's entries matched (docs/library.md "Search"): its title or channel,
 * the first chapter, the first caption run and the description, each that holds every term. Asked
 * of the page's media alone, through their own rows (each predicate is wrapped so the planner reads
 * the media's rows rather than the trigram index's every match).
 */

/** What a page row brings: its media, the names it shows, and every tier the search found it in. */
export interface MatchedRow {
  media_id: string;
  title: string;
  channel: string | null;
  tiers: number[];
  /** The still it was found by, and where it is served; null for none. */
  still: (Pick<SearchStill, "gridUrl" | "at"> & { start: number }) | null;
}

/** `expr` ILIKE every pattern, checked row by row. */
const holdsAll = (expr: RawBuilder<unknown>, patterns: string[]) =>
  sql<boolean>`(${sql.join(
    patterns.map((p) => sql`(${expr} ILIKE ${p}) IS TRUE`),
    sql` AND `,
  )})`;

async function chapterMatches(db: Kysely<Database>, ids: string[], p: string[], terms: string[]) {
  if (ids.length === 0) return [];
  const { rows } = await sql<{ media_id: string; start: number | null; title: string }>`
    SELECT DISTINCT ON (m.id) m.id AS media_id, (c.ch ->> 'start')::double precision AS start,
      c.ch ->> 'title' AS title
    FROM media m, jsonb_array_elements(m.chapters) WITH ORDINALITY AS c (ch, o)
    WHERE m.id = ANY(${ids}::uuid[]) AND ${holdsAll(sql`(c.ch ->> 'title')`, p)}
    ORDER BY m.id, c.o`.execute(db);
  return rows.map((r): [string, SearchHit] => [
    r.media_id,
    { in: "chapter", snippet: snippet(r.title, terms).parts, start: Math.max(0, r.start ?? 0) },
  ]);
}

/**
 * The description `ownerId` shows: their own (docs/library.md#your-own-details), else the site's.
 * Words it doesn't hold were found in the title or the channel, which then come before it.
 */
async function descriptionMatches(
  db: Kysely<Database>,
  ownerId: string,
  found: readonly MatchedRow[],
  terms: string[],
) {
  const ids = found.map((r) => r.media_id);
  if (ids.length === 0) return [];
  const rows = await db
    .selectFrom("media as m")
    .leftJoin("media_edits as ed", (j) =>
      j.onRef("ed.media_id", "=", "m.id").on("ed.user_id", "=", ownerId),
    )
    .select(["m.id", eff.description.as("description")])
    .where("m.id", "in", ids)
    .execute();
  const byId = new Map(rows.map((r) => [r.id, r.description ?? ""]));
  return found.flatMap((r): [string, SearchHit][] => {
    const text = byId.get(r.media_id) ?? "";
    const held = text.toLowerCase();
    const alone = terms.every((term) => held.includes(term.toLowerCase()));
    const named = r.tiers.includes(TIER.title) || r.tiers.includes(TIER.channel);
    const hit: SearchHit = { in: "description", snippet: snippet(text, terms).parts, start: null };
    return [...(alone || named ? [] : namesWithWords(r, terms)), hit].map((h) => [r.media_id, h]);
  });
}

async function captionMatches(db: Kysely<Database>, ids: string[], p: string[], terms: string[]) {
  if (ids.length === 0) return [];
  const { rows } = await sql<{
    media_id: string;
    text: string;
    line_at: number[];
    line_start: number[];
  }>`
    SELECT DISTINCT ON (s.media_id) s.media_id, s.text, s.line_at, s.line_start
    FROM caption_segments s
    WHERE s.media_id = ANY(${ids}::uuid[]) AND ${holdsAll(sql`s.text`, p)}
    ORDER BY s.media_id, s.start_s, s.subtitle_id, s.seq`.execute(db);
  return rows.map((r): [string, SearchHit] => {
    const s = snippet(r.text, terms);
    return [
      r.media_id,
      { in: "captions", snippet: s.parts, start: startAt(s.anchor, r.line_at, r.line_start) },
    ];
  });
}

/** A title or a channel's name, the whole of it, for the tile to mark the words in. */
const inName = (source: "title" | "channel", name: string, terms: string[]): SearchHit => ({
  in: source,
  snippet: marked(name, terms),
  start: null,
});

/** The row's title and channel, each if it holds any of the words. */
const namesWithWords = (r: MatchedRow, terms: string[]): SearchHit[] =>
  [inName("title", r.title, terms), inName("channel", r.channel ?? "", terms)].filter((hit) =>
    hit.snippet.some((part) => part.mark),
  );

/** A title's match, or its and its channel's name's together: then each that holds some words. */
function nameMatches(rows: readonly MatchedRow[], terms: string[]) {
  return rows.flatMap((r): [string, SearchHit][] => {
    if (r.tiers.includes(TIER.title)) return [[r.media_id, inName("title", r.title, terms)]];
    if (!r.tiers.includes(TIER.channel)) return [];
    return namesWithWords(r, terms).map((hit) => [r.media_id, hit]);
  });
}

/** The stills' matches: no words to show, and where they are. */
async function pictureMatches(
  db: Kysely<Database>,
  rows: readonly MatchedRow[],
): Promise<[string, SearchHit][]> {
  const found = rows.flatMap(({ media_id, still }) =>
    still === null ? [] : [{ media_id, still }],
  );
  if (found.length === 0) return [];
  const shapes = await db
    .selectFrom("scrub_previews")
    .select(["media_id", "width", "height"])
    .where(
      "media_id",
      "in",
      found.map((r) => r.media_id),
    )
    .execute();
  const shapeOf = new Map(shapes.map(({ media_id, ...shape }) => [media_id, shape]));
  return found.map(({ media_id, still: { start, ...still } }) => {
    const shape = shapeOf.get(media_id);
    // Its grids gone meanwhile, there is nothing to show; the moment stands.
    const shown = shape === undefined ? {} : { still: { ...still, ...shape } };
    return [media_id, { in: "picture", snippet: [], start, ...shown }];
  });
}

/** The strongest of `hits` in words that a tile's title and channel don't show already. */
export function beyondNames(hits: readonly SearchHit[]): SearchMatch | null {
  for (const { in: source, ...hit } of hits)
    if (source !== "title" && source !== "channel" && source !== "picture")
      return { in: source, snippet: hit.snippet, start: hit.start };
  return null;
}

/**
 * Every place each row matched, by media id, the strongest first, in the words of `ownerId` (whose
 * entries they are). Where no one place holds every word, each that holds some.
 */
export async function matchesFor(
  db: Kysely<Database>,
  ownerId: string,
  terms: string[],
  rows: readonly MatchedRow[],
): Promise<Map<string, SearchHit[]>> {
  const p = terms.map(likePattern);
  const inTier = (tier: number) => rows.filter((r) => r.tiers.includes(tier));
  const idsIn = (tier: number) => inTier(tier).map((r) => r.media_id);
  const found = [
    nameMatches(rows, terms),
    ...(await Promise.all([
      pictureMatches(db, rows),
      chapterMatches(db, idsIn(TIER.chapter), p, terms),
      captionMatches(db, idsIn(TIER.captions), p, terms),
      descriptionMatches(db, ownerId, inTier(TIER.description), terms),
    ])),
  ];
  const hits = new Map<string, SearchHit[]>();
  for (const [id, hit] of found.flat()) hits.set(id, [...(hits.get(id) ?? []), hit]);
  // As the search ranked each media's places.
  for (const r of rows) {
    // A name with only some of the words goes with the place that needed it.
    const needing = r.tiers.indexOf(
      r.tiers.includes(TIER.channel) ? TIER.channel : TIER.description,
    );
    const rank = (hit: SearchHit) => {
      const own = r.tiers.indexOf(TIER[hit.in satisfies SearchHitSource]);
      return own === -1 ? needing : own;
    };
    hits.get(r.media_id)?.sort((a, b) => rank(a) - rank(b));
  }
  return hits;
}
