import { getRouteApi, useNavigate, useRouterState } from "@tanstack/react-router";
import { SearchIn, type LibraryKind } from "@uroboros/contract";
import { useMemo } from "react";

import { ChannelPage } from "@/library/ChannelPage";
import { rangeOf } from "@/library/clipRange";
import { ItemPage } from "@/library/ItemPage";
import { LibraryPage, type LibraryViewFilters } from "@/library/LibraryPage";
import { PlaylistPage } from "@/library/PlaylistPage";
import type { PlayQueue } from "@/library/UpNext";

function filtersFrom(searchStr: string): LibraryViewFilters {
  const p = new URLSearchParams(searchStr);
  const text = (k: string) => {
    const v = p.get(k);
    return v === null || v === "" ? {} : { [k]: v };
  };
  const watched = p.get("watched");
  const sort = p.get("sort");
  const place = SearchIn.safeParse(p.get("in"));
  return {
    ...text("q"),
    // Only a search looks somewhere.
    ...(place.success && (p.get("q") ?? "") !== "" ? { in: place.data } : {}),
    ...text("tag"),
    ...(sort === "uploaded" || sort === "title" || sort === "duration" ? { sort } : {}),
    ...(watched === "true" || watched === "false" ? { watched: watched === "true" } : {}),
    ...(p.get("showHidden") === "true" ? { showHidden: true } : {}),
  };
}

/** A library view at `path`, with its search and filters kept in the URL. */
function LibraryView({ kind, path }: { kind: LibraryKind; path: "/" | "/library/audio" }) {
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  const navigate = useNavigate();
  return (
    <LibraryPage
      kind={kind}
      filters={filtersFrom(searchStr)}
      onFilters={(f) => {
        const p = new URLSearchParams();
        for (const [k, v] of Object.entries(f)) if (v !== undefined) p.set(k, String(v));
        const query = p.toString();
        void navigate({ href: query === "" ? path : `${path}?${query}` });
      }}
    />
  );
}

/** `/`: Library › Videos (the top bar's search sets `q`, and a search shows audio too). */
export function LibraryRoute() {
  return <LibraryView kind="video" path="/" />;
}

/** `/library/audio`: Library › Audio, the files with sound alone. */
export function AudioRoute() {
  return <LibraryView kind="audio" path="/library/audio" />;
}

// Each page reads its own route's parameter, never the location: while a navigation away is
// under way the location is already the next page's, and a page reading its last segment would
// fetch, say, the video "downloads" before it unmounts. The code-based route tree leaves params
// untyped (`any`), so each `select` states its parameter's type.
const channelRoute = getRouteApi("/library/channels/$channelKey");
const playlistRoute = getRouteApi("/library/playlists/$playlistId");
const itemRoute = getRouteApi("/library/$entryId");

export function ChannelRoute() {
  return (
    <ChannelPage
      channelKey={channelRoute.useParams({ select: (p: { channelKey: string }) => p.channelKey })}
    />
  );
}

export function PlaylistRoute() {
  return (
    <PlaylistPage
      playlistId={playlistRoute.useParams({ select: (p: { playlistId: string }) => p.playlistId })}
    />
  );
}

/**
 * A watch page; `?list=<playlist id>` plays one of the person's playlists in order from it,
 * `?share=<share id>` a playlist shared with them, and `?t=<seconds>` starts there (a search
 * match's moment) instead of where the person left off. With `&end=<seconds>` too, the video opens
 * at a clip (docs/sharing.md#clips), which the player marks. `?clip=<saved clip id>` plays one of
 * the person's saved clips on its own (Library › Clips).
 */
export function ItemRoute() {
  const entryId = itemRoute.useParams({ select: (p: { entryId: string }) => p.entryId });
  const queue = itemRoute.useSearch({ select: queueOf });
  const startAt = itemRoute.useSearch({ select: startOf });
  const end = itemRoute.useSearch({ select: (s: { end?: unknown }) => startOf({ t: s.end }) });
  const range = useMemo(() => rangeOf({ t: startAt, end }), [startAt, end]);
  const savedClipId = itemRoute.useSearch({
    select: (s: { clip?: unknown }) => (typeof s.clip === "string" ? s.clip : null),
  });
  return (
    <ItemPage
      entryId={entryId}
      queue={queue}
      startAt={startAt}
      range={range}
      savedClipId={savedClipId}
    />
  );
}

/** `?t=`: seconds, 0 or more (the router reads `?t=754` as a number); anything else is none. */
export function startOf(s: { t?: unknown }): number | null {
  const t = typeof s.t === "string" && s.t.trim() !== "" ? Number(s.t) : s.t;
  return typeof t === "number" && Number.isFinite(t) && t >= 0 ? t : null;
}

function queueOf(s: { list?: unknown; share?: unknown }): PlayQueue | null {
  if (typeof s.list === "string") return { kind: "playlist", id: s.list };
  if (typeof s.share === "string") return { kind: "share", id: s.share };
  return null;
}
