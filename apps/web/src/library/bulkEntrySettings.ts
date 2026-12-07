import {
  MAX_TAGS,
  Tag,
  UPLOAD_CREATOR_CHARS,
  type EntryPatch,
  type LibraryPageEntry,
} from "@uroboros/contract";

import type { BulkSpec, BulkUnit } from "@/lib/bulkForm";

/**
 * Editing several videos with one form (docs/library.md#editing-several-at-once): their channel,
 * Keep and tags, each tag on its own, so ticking or unticking one leaves every video's other tags
 * its own.
 */

/** What the form needs of a video: a library tile has it. */
export type BulkEntry = Pick<
  LibraryPageEntry,
  "id" | "title" | "channel" | "tags" | "kept" | "subscription"
>;

/** One tag's setting: whether the video has it. */
export type TagKey = `tag:${string}`;
export const tagKey = (tag: string): TagKey => `tag:${tag}`;
const isTagKey = (key: string): key is TagKey => key.startsWith("tag:");

export type EntryValues = {
  channel: string;
  kept: boolean;
  /** Tags to give every one of them, typed in the form. */
  addTags: string[];
} & Record<TagKey, boolean>;

export type EntrySetting = "channel" | "kept" | "addTags" | TagKey;

/** Keep, on a video from a subscription whose retention could remove it (as its ⋮ offers it). */
export const keepMatters = (entry: BulkEntry) => entry.subscription?.hasRetention === true;

/**
 * The form over `entries`: their channel, Keep, a field of tags to add, and one setting per tag
 * any of them has (`tags`, sorted).
 */
export function entrySettings(entries: readonly BulkEntry[]): {
  spec: BulkSpec<EntryValues, EntrySetting, BulkEntry>;
  tags: string[];
} {
  const tags = [...new Set(entries.flatMap((e) => e.tags))].sort();
  const one = (key: keyof EntryValues): BulkUnit<EntryValues> => ({ keys: [key] });
  const units = {
    channel: one("channel"),
    kept: one("kept"),
    addTags: one("addTags"),
    ...Object.fromEntries(tags.map((t) => [tagKey(t), one(tagKey(t))])),
  } as Record<EntrySetting, BulkUnit<EntryValues>>;
  return {
    tags,
    spec: {
      units,
      valuesOf: (e) => ({
        channel: e.channel ?? "",
        kept: e.kept,
        addTags: [],
        ...Object.fromEntries(tags.map((t) => [tagKey(t), e.tags.includes(t)])),
      }),
      applies: (unit, e) => unit !== "kept" || keepMatters(e),
    },
  };
}

/** The tags a video's values hold: those of its tag settings that are on, and those added. */
export function tagsOf(values: EntryValues): string[] {
  const on = (Object.keys(values) as (keyof EntryValues)[])
    .filter((k): k is TagKey => typeof k === "string" && isTagKey(k) && values[k] === true)
    .map((k) => k.slice("tag:".length));
  return [...new Set([...on, ...values.addTags])].sort();
}

const sameList = (x: readonly string[], y: readonly string[]) =>
  x.length === y.length && x.every((v, i) => v === y[i]);

/** A video's own patch, as its own routes take it: only what differs from what it has. */
export function toEntryPatch(next: EntryValues, own: EntryValues): EntryPatch {
  const channel = next.channel.trim();
  const tags = tagsOf(next);
  return {
    ...(channel === own.channel.trim() ? {} : { details: { creator: channel } }),
    ...(sameList(tags, tagsOf(own)) ? {} : { tags }),
    ...(next.kept === own.kept ? {} : { kept: next.kept }),
  };
}

/** Why a channel typed for all of them (or the `one`) is refused, or null. */
export function channelProblem(channel: string, one = false): string | null {
  const name = channel.trim();
  if (name === "") return one ? "Name its channel." : "Name their channel.";
  if (name.length > UPLOAD_CREATOR_CHARS)
    return `Up to ${String(UPLOAD_CREATOR_CHARS)} characters.`;
  return null;
}

/** A tag typed to add, as the server keeps it (trimmed, lower-cased, 1–32), or null if refused. */
export function normalTag(text: string): string | null {
  const tag = Tag.safeParse(text);
  return tag.success ? tag.data : null;
}

/** The videos that would hold more than `MAX_TAGS` tags, as `nextOf` sets them. */
export function tagOverflow(
  entries: readonly BulkEntry[],
  nextOf: (entry: BulkEntry) => EntryValues,
): string[] {
  return entries.flatMap((e) => (tagsOf(nextOf(e)).length > MAX_TAGS ? [e.title] : []));
}

/** What will change, as the form labels it: every tag setting is Tags. */
export function changedLabels(changed: readonly EntrySetting[]): string[] {
  const label = (unit: EntrySetting) =>
    unit === "channel" ? "Channel" : unit === "kept" ? "Keep" : "Tags";
  return [...new Set(changed.map(label))];
}
