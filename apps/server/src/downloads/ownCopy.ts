import { fetchKey } from "./fetchKey.ts";

/**
 * A download with its owner's cookies (docs/downloads.md "Cookies") is theirs alone: what they can
 * see signed in, others here may not. So it goes under a revision of its own, which gives it its
 * own fetch, nobody else waiting on it, and its own stored copy, nobody else's download taking it.
 */

const MINE = "~mine-";

/** The revision `userId`'s downloads of `revision` go under with their cookies. */
export const ownRevision = (revision: string, userId: string): string =>
  `${plainRevision(revision)}${MINE}${userId}`;

/** The revision everyone's downloads go under, of one's own or as it is. */
export const plainRevision = (revision: string): string => revision.split(MINE)[0] ?? revision;

/** Whether `revision` is one person's own, `userId`'s when given. */
export const isOwnRevision = (revision: string, userId?: string): boolean =>
  revision.includes(`${MINE}${userId ?? ""}`);

export interface Fetched {
  extractor: string;
  video_id: string;
  profile_id: string;
  profile_revision: string;
}

const under = (row: Fetched, revision: string) => ({
  profile_revision: revision,
  fetch_key: fetchKey(row.extractor, row.video_id, row.profile_id, revision),
});

/** Both revisions `userId`'s downloads of `revision` may be under: everyone's, and their own. */
export const bothRevisions = (revision: string, userId: string): string[] => [
  plainRevision(revision),
  ownRevision(revision, userId),
];

/** The fetches of this download that a person could be waiting on: everyone's, and their own. */
export const bothKeys = (row: Fetched, userId: string): string[] =>
  bothRevisions(row.profile_revision, userId).map((revision) => under(row, revision).fetch_key);

/**
 * Whether its owner may ever be asked for their cookies for this download: not for a Refetch, nor an
 * automatic one's better copy, which replaces everyone's.
 */
export const mayHaveCookies = (row: {
  version_for_entry_id: string | null;
  upgrade_of_rendition_id: string | null;
}): boolean => row.version_for_entry_id === null && row.upgrade_of_rendition_id === null;

/**
 * What every end of a download sets: a yes is over with the try it was for, and there is nothing
 * left to offer. On the row itself, as whatever queues it again may know nothing of cookies (a
 * replica of the release before); its revision still says it had them.
 */
export const NO_COOKIES = { cookies_ok_at: null, cookies_offered_at: null } as const;

/** What puts a download under its owner's yes: a fetch of its own, with their cookies. */
export const withYes = (row: Fetched, userId: string) => ({
  ...under(row, ownRevision(row.profile_revision, userId)),
  cookies_ok_at: new Date(),
  cookies_offered_at: null,
});

/** What ends it: the download waits on the fetch everyone's do, without cookies, as it did before. */
export const withoutYes = (row: Fetched) => ({
  ...under(row, plainRevision(row.profile_revision)),
  ...NO_COOKIES,
});
