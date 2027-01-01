import {
  ChannelSummary,
  FormatProfile,
  LibraryItem,
  TagsBody,
  LibraryPage,
  SaveLink,
  type EntryDetailsBody,
  type EntryEdit,
  type FormatProfilePatch,
  type LibraryKind,
  type LibrarySort,
  type NewFormatProfileBody,
  type SearchIn,
} from "@uroboros/contract";
import {
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { z } from "zod";

import {
  ApiError,
  deleteJson,
  getJson,
  patchJson,
  postJson,
  postNoContent,
  putBytes,
  putJson,
  putNoContent,
} from "./client";
import { downloadKeys } from "./downloads";

const libraryKey = ["api", "library"] as const;

/**
 * Fetches the library's lists again (the suggestions, the grid's pages, the palette's lookup, the
 * channels), not the entries' own pages: what a finished download or upload changes. Only the lists
 * on screen fetch at once; the rest do when next shown. A fetch already under way starts over, as
 * its answer may predate the change.
 */
export function refreshLibraryLists(client: QueryClient): Promise<void> {
  return client.invalidateQueries({
    queryKey: libraryKey,
    predicate: (query) => query.queryKey[2] !== "item",
  });
}

/** What the library is narrowed to; every field maps to a query parameter of `GET /api/library`. */
export interface LibraryFilters {
  q?: string;
  /** With `q`: the one place to look in. */
  in?: SearchIn;
  /** A pasted link: the entries of the video it points at. */
  url?: string;
  channel?: string;
  /** A YouTube playlist's id. */
  source?: string;
  /** A manual playlist's id. */
  playlist?: string;
  tag?: string;
  watched?: boolean;
  /** Only videos in one of the caller's playlists, of either kind (true), or in none (false). */
  inPlaylist?: boolean;
  /** Only videos one of the caller's playlists hides from the library (true), or none hides (false). */
  hidden?: boolean;
  /** Only the files with a picture (video), or only those with sound alone (audio). */
  kind?: LibraryKind;
  sort?: LibrarySort;
  /** Entries per page (the server's 60 when omitted). */
  limit?: number;
}

export function libraryQuery(f: LibraryFilters, cursor: string | null): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (v !== undefined && v !== "") params.set(k, String(v));
  }
  if (cursor !== null) params.set("cursor", cursor);
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

/**
 * Whether to try a library query once more: never a search the server refused (400) or cut short
 * (503, too long or too many at once; docs/library.md "Search"), which would only add to the load.
 */
export function retryLibrary(f: LibraryFilters) {
  return (failures: number, err: unknown): boolean =>
    failures < 1 &&
    !(f.q !== undefined && err instanceof ApiError && (err.status === 400 || err.status === 503));
}

/** The caller's library, filtered, a page (60) at a time; `fetchNextPage` loads the next. */
export function useLibraryPages(f: LibraryFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: [...libraryKey, "pages", f],
    enabled,
    retry: retryLibrary(f),
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) =>
      getJson(`/api/library${libraryQuery(f, pageParam)}`, LibraryPage, { signal }),
    getNextPageParam: (last) => last.nextCursor,
  });
}

/**
 * A quick look into the library (the Ctrl+K palette): the first `limit` entries that match. While
 * the next text's answer loads, the last one stays on screen instead of flickering away.
 */
export function useLibraryLookup(f: LibraryFilters, enabled: boolean) {
  return useQuery({
    queryKey: [...libraryKey, "lookup", f],
    enabled,
    retry: retryLibrary(f),
    queryFn: ({ signal }) =>
      getJson(`/api/library${libraryQuery(f, null)}`, LibraryPage, { signal }),
    placeholderData: keepPreviousData,
    select: (page) => page.entries,
  });
}

/**
 * The first page as Library › Videos and Audio show it (nothing a playlist or channel of the
 * caller's hides), newest first: the suggestions beside the player.
 */
export function useLibrary() {
  return useQuery({
    queryKey: [...libraryKey, "suggestions"],
    queryFn: ({ signal }) =>
      getJson(`/api/library${libraryQuery({ hidden: false }, null)}`, LibraryPage, { signal }),
    select: (page) => page.entries,
  });
}

export function useChannels() {
  return useQuery({
    queryKey: [...libraryKey, "channels"],
    queryFn: ({ signal }) => getJson("/api/library/channels", z.array(ChannelSummary), { signal }),
  });
}

/**
 * Keeps a channel's videos out of Library › Videos and Audio, or lets them back (docs/library.md
 * "Hiding from the library"), refreshing the channels, every library list and the downloads running.
 */
export function useSetChannelHidden() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ key, hidden }: { key: string; hidden: boolean }) =>
      putNoContent(`/api/library/channels/${encodeURIComponent(key)}/hidden`, { hidden }),
    onSettled: () => {
      // Its videos downloading now are hidden, or not, with it.
      void client.invalidateQueries({ queryKey: downloadKeys.active });
      return client.invalidateQueries({ queryKey: libraryKey });
    },
  });
}

export function useRemoveEntry() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteJson(`/api/library/${encodeURIComponent(id)}`),
    onSettled: () => client.invalidateQueries({ queryKey: libraryKey }),
  });
}

const profilePath = (id: string) => `/api/format-profiles/${encodeURIComponent(id)}`;

function useProfileMutation<A, R>(fn: (arg: A) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => client.invalidateQueries({ queryKey: downloadKeys.profiles }),
  });
}

/** Adds a profile of the caller's own; nobody else sees it. */
export const useCreateProfile = () =>
  useProfileMutation((body: NewFormatProfileBody) =>
    postJson("/api/format-profiles", FormatProfile, body),
  );
export const usePatchProfile = () =>
  useProfileMutation(({ id, patch }: { id: string; patch: FormatProfilePatch }) =>
    patchJson(profilePath(id), FormatProfile, patch),
  );
export const useDeleteProfile = () =>
  useProfileMutation((id: string) => deleteJson(profilePath(id)));
/** Makes a built-in or own profile the one the caller downloads with when they pick none. */
export const useSetDefaultProfile = () =>
  useProfileMutation((profileId: string) =>
    putNoContent("/api/format-profiles/default", { profileId }),
  );

/**
 * Brings back the built-ins the caller deleted or edited, and the built-in default; their own
 * profiles stay (one sharing a built-in's name renamed apart).
 */
export const useResetProfiles = () =>
  useProfileMutation<undefined, FormatProfile[]>(() =>
    postJson("/api/format-profiles/reset", z.array(FormatProfile)),
  );

export const itemKey = (id: string) => ["api", "library", "item", id] as const;
/** One entry with its chapters, subtitles and stream URL. */
export function useItem(id: string) {
  return useQuery({
    queryKey: itemKey(id),
    queryFn: ({ signal }) =>
      getJson(`/api/library/${encodeURIComponent(id)}`, LibraryItem, { signal }),
  });
}

export const reportProgress = (id: string, position: number, duration: number) =>
  putNoContent(`/api/library/${encodeURIComponent(id)}/progress`, { position, duration });

/**
 * Registers a short-lived link that saves the entry's file without the session cookie, under the
 * token the app chose, for the installed iPhone app's Save (docs/downloads.md#saving-a-file). It
 * keeps going as Safari puts the app away.
 */
export const entrySaveLink = (id: string, token: string) =>
  postJson(
    `/api/library/${encodeURIComponent(id)}/save-link`,
    SaveLink,
    { token },
    { keepalive: true },
  );

export const setWatched = (id: string, watched: boolean) =>
  putNoContent(`/api/library/${encodeURIComponent(id)}/watched`, { watched });

/** Keep an entry from a subscription: retention never removes it. */
export const setKept = (id: string, kept: boolean) =>
  putNoContent(`/api/library/${encodeURIComponent(id)}/kept`, { kept });

/**
 * Fetch the video's SponsorBlock segments again (its owner's, docs/automation.md#sponsorblock): the
 * live stream's `skips` event says how it went.
 */
export const refetchSkipSegments = (id: string) =>
  postNoContent(`/api/library/${encodeURIComponent(id)}/skip-segments/refetch`);

/**
 * Fetch the video again as a new version of the caller's own entry (docs/library.md "Versions"):
 * the site is asked first, and nothing is fetched while it has the same file, unless `force` (Fetch
 * anyway); a `refetch` live event says how it went. Its download shows in Downloads, and the entry
 * plays the new copy once it lands.
 */
export const refetchEntry = (id: string, force = false) =>
  postNoContent(`/api/library/${encodeURIComponent(id)}/refetch`, { force });

/** Play another of the caller's own entry's versions. */
export const setVersion = (id: string, versionId: string) =>
  putNoContent(`/api/library/${encodeURIComponent(id)}/version`, { versionId });

/** Remove one of the caller's own entry's versions; the newest left plays. */
export const deleteVersion = (id: string, versionId: string) =>
  deleteJson(`/api/library/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}`);

/**
 * Refresh the video's SponsorBlock segments quietly, as its page opens (its owner's, at most once
 * an hour per file, docs/automation.md#sponsorblock): a quiet `skips` event follows only if
 * something changed.
 */
export const refreshSkipSegments = (id: string) =>
  postNoContent(`/api/library/${encodeURIComponent(id)}/skip-segments/refresh`);

/**
 * A video's new details, only those given: for everyone on the person's own upload
 * (docs/uploads.md), for them alone on any other video of theirs (docs/library.md#your-own-details).
 */
export const editDetails = (id: string, details: EntryDetailsBody) =>
  patchJson(`/api/library/${encodeURIComponent(id)}/details`, LibraryItem, details);

/** Drops the person's own details of a video, back to its site's (or its uploader's). */
export const resetDetails = (id: string) =>
  deleteJson(`/api/library/${encodeURIComponent(id)}/details`);

/** An uploaded video's new thumbnail (its uploader only). */
export const replaceThumbnail = (id: string, image: Blob) =>
  putBytes(`/api/library/${encodeURIComponent(id)}/thumbnail`, LibraryItem, image);

export const setTags = (id: string, tags: string[]) =>
  putJson(`/api/library/${encodeURIComponent(id)}/tags`, TagsBody, { tags });

/**
 * Each entry's own patch, all or nothing (docs/library.md#editing-several-at-once): one refused
 * entry, or one no longer the person's, changes none of them.
 */
export const bulkEditEntries = (items: EntryEdit[]) =>
  postNoContent("/api/library/bulk/edit", { items });

/** Removes each entry from the person's library, all or nothing. */
export const bulkRemoveEntries = (ids: string[]) =>
  postNoContent("/api/library/bulk/delete", { ids });
