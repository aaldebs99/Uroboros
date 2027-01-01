import type { SearchHit, SearchMatch } from "@uroboros/contract";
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

/** The description `ownerId` shows: their own (docs/library.md#your-own-details), else the site's. */
async function descriptionMatches(
  db: Kysely<Database>,
  ownerId: string,
  ids: string[],
  terms: string[],
) {
  if (ids.length === 0) return [];
  const rows = await db
    .selectFrom("media as m")
    .leftJoin("media_edits as ed", (j) =>
      j.onRef("ed.media_id", "=", "m.id").on("ed.user_id", "=", ownerId),
    )
    .select(["m.id", eff.description.as("description")])
    .where("m.id", "in", ids)
    .execute();
  return rows.map((r): [string, SearchHit] => [
    r.id,
    { in: "description", snippet: snippet(r.description ?? "", terms).parts, start: null },
  ]);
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

/** A title's match, or its channel's name's: the whole of it, for the tile to mark the words in. */
function nameMatches(rows: readonly MatchedRow[], terms: string[]) {
  return rows.flatMap((r): [string, SearchHit][] => {
    if (r.tiers.includes(TIER.title))
      return [[r.media_id, { in: "title", snippet: marked(r.title, terms), start: null }]];
    if (r.tiers.includes(TIER.channel))
      return [
        [r.media_id, { in: "channel", snippet: marked(r.channel ?? "", terms), start: null }],
      ];
    return [];
  });
}

/** The strongest of `hits` that a tile's title and channel don't show already. */
export function beyondNames(hits: readonly SearchHit[]): SearchMatch | null {
  for (const { in: source, ...hit } of hits)
    if (source !== "title" && source !== "channel") return { in: source, ...hit };
  return null;
}

/**
 * Every place each row matched, by media id, the strongest first, in the words of `ownerId` (whose
 * entries they are).
 */
export async function matchesFor(
  db: Kysely<Database>,
  ownerId: string,
  terms: string[],
  rows: readonly MatchedRow[],
): Promise<Map<string, SearchHit[]>> {
  const p = terms.map(likePattern);
  const inTier = (tier: number) =>
    rows.filter((r) => r.tiers.includes(tier)).map((r) => r.media_id);
  // In the order of `TIER`, the strongest first, so each media's hits are too.
  const found = [
    nameMatches(rows, terms),
    ...(await Promise.all([
      chapterMatches(db, inTier(TIER.chapter), p, terms),
      captionMatches(db, inTier(TIER.captions), p, terms),
      descriptionMatches(db, ownerId, inTier(TIER.description), terms),
    ])),
  ];
  const hits = new Map<string, SearchHit[]>();
  for (const [id, hit] of found.flat()) hits.set(id, [...(hits.get(id) ?? []), hit]);
  return hits;
}
