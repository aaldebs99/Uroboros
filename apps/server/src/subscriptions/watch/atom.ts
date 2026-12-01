/**
 * YouTube's Atom (docs/automation.md#watching-for-new-videos): the public feed of a channel or a
 * playlist, and what Google's WebSub hub pushes. Read with a few patterns rather than an XML
 * parser: only the video, its channel and when it was published matter, in a shape YouTube has
 * kept for years.
 */

/** One video in a feed. */
export interface AtomEntry {
  videoId: string;
  /** The channel's UC… id; null when the entry names none. */
  channelId: string | null;
  /** Null when missing or unreadable. */
  published: Date | null;
}

/** What a feed says: its videos, and (in a push) the ones deleted. */
export interface AtomFeed {
  entries: AtomEntry[];
  deleted: string[];
}

const VIDEO_ID = /^[\w-]{11}$/;
const CHANNEL_ID = /^UC[\w-]{22}$/;

/** The text of `<tag>` in `xml`, trimmed; null when absent. */
function textOf(xml: string, tag: string): string | null {
  const open = xml.indexOf(`<${tag}>`);
  if (open === -1) return null;
  const start = open + tag.length + 2;
  const close = xml.indexOf(`</${tag}>`, start);
  return close === -1 ? null : xml.slice(start, close).trim();
}

function dateOf(text: string | null): Date | null {
  if (text === null) return null;
  const at = new Date(text);
  return Number.isNaN(at.getTime()) ? null : at;
}

function entryOf(xml: string): AtomEntry | null {
  const videoId = textOf(xml, "yt:videoId");
  if (videoId === null || !VIDEO_ID.test(videoId)) return null;
  const channelId = textOf(xml, "yt:channelId");
  return {
    videoId,
    channelId: channelId !== null && CHANNEL_ID.test(channelId) ? channelId : null,
    published: dateOf(textOf(xml, "published")),
  };
}

/** The videos of an Atom document, in its order (newest first in YouTube's), and deletions. */
export function parseAtom(xml: string): AtomFeed {
  const entries: AtomEntry[] = [];
  for (const match of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const entry = entryOf(match[1] ?? "");
    if (entry !== null) entries.push(entry);
  }
  const deleted: string[] = [];
  for (const match of xml.matchAll(/<at:deleted-entry\b[^>]*\bref="yt:video:([\w-]{11})"/g)) {
    if (match[1] !== undefined) deleted.push(match[1]);
  }
  return { entries, deleted };
}
