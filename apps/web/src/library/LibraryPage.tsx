import { Link } from "@tanstack/react-router";
import { SEARCH_MIN_CHARS, type LibraryKind, type SearchIn } from "@uroboros/contract";
import { Download, Eye, EyeOff, Library, Music, SearchX } from "lucide-react";

import { useInfo } from "@/api/client";
import { useChannels, type LibraryFilters } from "@/api/library";
import { usePlaylists } from "@/api/playlists";
import { useStreamChannels } from "@/api/streamChannels";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { LiveTile } from "@/streamChannels/LiveTile";
import { useLookAtChannels } from "@/streamChannels/useLookAtChannels";

import { Chip, ChipRow, FilterChip } from "./Chips";
import { LibraryGrid } from "./LibraryGrid";
import { useDownloadingTiles } from "./useDownloadingTiles";
import { ViewTabs } from "./ViewTabs";

const SORTS = [
  { value: "", label: "Newest first" },
  { value: "uploaded", label: "Upload date" },
  { value: "title", label: "Title" },
  { value: "duration", label: "Longest first" },
] as const;

const WATCHED = [
  { label: "All", value: undefined },
  { label: "Unwatched", value: false },
  { label: "Watched", value: true },
] as const;

/** Where a search may look, the strongest place first; the pictures only with smart search on. */
const PLACES: { label: string; value: SearchIn | undefined }[] = [
  { label: "Everything", value: undefined },
  { label: "Title or channel", value: "title" },
  { label: "Chapters", value: "chapter" },
  { label: "In the picture", value: "picture" },
  { label: "Captions", value: "captions" },
  { label: "Descriptions", value: "description" },
];

/** A library view's filters: what the grid asks for, and Show hidden, kept in the URL but never sent. */
export interface LibraryViewFilters extends LibraryFilters {
  showHidden?: true;
}

function without(f: LibraryViewFilters, key: keyof LibraryViewFilters): LibraryViewFilters {
  const { [key]: _gone, ...rest } = f;
  return rest;
}

/** The place a search looks in, one chip each; only a search has one. */
function SearchPlaces({
  filters,
  onFilters,
}: {
  filters: LibraryViewFilters;
  onFilters: (f: LibraryViewFilters) => void;
}) {
  const pictures = useInfo().data?.smartSearch === true;
  // An old address may still say it: its chip then shows what narrows the page.
  const places = PLACES.filter(
    (p) => pictures || p.value !== "picture" || filters.in === "picture",
  );
  return (
    <ChipRow label="Search in">
      {places.map(({ label, value }) => (
        <Chip
          key={label}
          pressed={filters.in === value}
          onClick={() => {
            onFilters(value === undefined ? without(filters, "in") : { ...filters, in: value });
          }}
        >
          {label}
        </Chip>
      ))}
    </ChipRow>
  );
}

/**
 * What the grid asks for: the view's kind, and nothing a playlist or a channel hides from the library
 * unless Show hidden is on (docs/library.md "Hiding from the library"); a search finds both kinds,
 * hidden or not.
 */
function gridFilters(
  { showHidden, ...filters }: LibraryViewFilters,
  kind: LibraryKind,
): LibraryFilters {
  if (filters.q !== undefined) return filters;
  return { ...filters, kind, ...(showHidden === true ? {} : { hidden: false }) };
}

/** Whether one of the person's playlists or channels keeps its videos out of the library. */
function useSomeHidden(): boolean {
  const playlists = usePlaylists().data?.some((p) => p.hideFromLibrary) ?? false;
  const channels = useChannels().data?.some((c) => c.hideFromLibrary) ?? false;
  return playlists || channels;
}

/** Whether something narrows the view: a search, a tag, Watched or Unwatched. */
const isNarrowed = (f: LibraryViewFilters) =>
  f.q !== undefined || f.tag !== undefined || f.watched !== undefined;

/**
 * The saved channels live now that show in the Library, as its first tiles (docs/streams.md#channels):
 * on Videos alone, and only while nothing narrows it.
 */
function useLiveTiles(kind: LibraryKind, filters: LibraryViewFilters) {
  const shown = kind === "video" && !isNarrowed(filters);
  const channels = useStreamChannels(shown).data ?? [];
  // Those never checked in the background are checked as the person looks.
  useLookAtChannels(shown);
  if (!shown) return [];
  return channels
    .filter((ch) => ch.live.state === "live" && ch.showInLibrary)
    .map((ch) => <LiveTile key={ch.id} channel={ch} />);
}

/**
 * What an empty page says: a filter left nothing, the playlists and channels that hide their videos
 * hid everything (`hiding`), or there's nothing yet, unless the page shows something `downloading`.
 */
function EmptyLibrary({
  kind,
  narrowed,
  hiding,
  downloading,
  onShowHidden,
}: {
  kind: LibraryKind;
  narrowed: boolean;
  hiding: boolean;
  downloading: boolean;
  onShowHidden: () => void;
}) {
  if (narrowed) {
    return (
      <EmptyState icon={SearchX} title="Nothing matches.">
        Try other words, or drop a filter.
      </EmptyState>
    );
  }
  if (hiding) {
    return (
      <EmptyState
        icon={EyeOff}
        title="Everything here is hidden by its playlists or channels."
        action={
          <Button onClick={onShowHidden}>
            <Eye aria-hidden />
            {kind === "audio" ? "Show hidden audio" : "Show hidden videos"}
          </Button>
        }
      >
        {kind === "audio"
          ? "A playlist's or channel's Hide from library keeps its audio out of here."
          : "A playlist's or channel's Hide from library keeps its videos out of here."}
      </EmptyState>
    );
  }
  if (downloading) return null;
  const audio = kind === "audio";
  return (
    <EmptyState
      icon={audio ? Music : Library}
      title={audio ? "No audio yet." : "Nothing here yet."}
      action={
        <Button asChild>
          <Link to="/downloads">
            <Download aria-hidden />
            Go to Downloads
          </Link>
        </Button>
      }
    >
      {audio
        ? "Audio you download with an audio-only profile shows up here."
        : "Videos you download show up here."}
    </EmptyState>
  );
}

/**
 * Library › Videos or Library › Audio: what the person has downloaded of that kind, searchable and
 * filterable (docs/library.md); a search shows both kinds. What a playlist hides from the library
 * stays out unless Show hidden is on, which the chip row offers while one of their playlists hides.
 */
export function LibraryPage({
  kind = "video",
  filters = {},
  onFilters = () => undefined,
}: {
  kind?: LibraryKind;
  filters?: LibraryViewFilters;
  /** The route keeps the filters in the URL. */
  onFilters?: (f: LibraryViewFilters) => void;
}) {
  const someHidden = useSomeHidden();
  const live = useLiveTiles(kind, filters);
  const showHidden = filters.showHidden === true;
  const narrowed = isNarrowed(filters);
  const downloading = useDownloadingTiles(kind, { shown: !narrowed, showHidden });
  const toggleHidden = () => {
    onFilters(showHidden ? without(filters, "showHidden") : { ...filters, showHidden: true });
  };
  // The server searches only from 3 characters (docs/library.md "Search"): fewer is not sent.
  const tooShort =
    filters.q !== undefined && Array.from(filters.q.trim()).length < SEARCH_MIN_CHARS;
  return (
    <section className="grid w-full grid-cols-1 gap-6">
      <PageHeader title="Library" />
      <ViewTabs />
      {/* The sort sits at the end of the chips' row; on phones the chips scroll beside it. */}
      <div className="flex items-center gap-3">
        <ChipRow>
          {WATCHED.map((w) => (
            <Chip
              key={w.label}
              pressed={filters.watched === w.value}
              onClick={() => {
                onFilters(
                  w.value === undefined
                    ? without(filters, "watched")
                    : { ...filters, watched: w.value },
                );
              }}
            >
              {w.label}
            </Chip>
          ))}
          {someHidden || showHidden ? (
            <Chip pressed={showHidden} onClick={toggleHidden}>
              Show hidden
            </Chip>
          ) : null}
          {filters.q === undefined ? null : (
            <FilterChip
              label={`“${filters.q}”`}
              onRemove={() => {
                onFilters(without(without(filters, "q"), "in"));
              }}
            />
          )}
          {filters.tag === undefined ? null : (
            <FilterChip
              label={filters.tag}
              onRemove={() => {
                onFilters(without(filters, "tag"));
              }}
            />
          )}
        </ChipRow>
        <label className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
          <span className="max-md:sr-only">Sort</span>
          <Select
            compact
            aria-label="Sort"
            value={filters.sort ?? ""}
            onChange={(e) => {
              const sort = e.target.value;
              onFilters(
                sort === ""
                  ? without(filters, "sort")
                  : { ...filters, sort: sort as NonNullable<LibraryFilters["sort"]> },
              );
            }}
          >
            {(filters.q === undefined
              ? SORTS
              : [{ value: "", label: "Best match" }, ...SORTS.slice(1)]
            ).map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {filters.q === undefined || tooShort ? null : (
        <SearchPlaces filters={filters} onFilters={onFilters} />
      )}
      {tooShort ? (
        <EmptyState icon={SearchX} title={`Type at least ${String(SEARCH_MIN_CHARS)} characters.`}>
          Search finds words in titles, channels, chapters, descriptions and captions.
        </EmptyState>
      ) : (
        <LibraryGrid
          filters={gridFilters(filters, kind)}
          lead={[...live, ...downloading]}
          empty={
            <EmptyLibrary
              kind={kind}
              narrowed={narrowed}
              hiding={someHidden && !showHidden}
              downloading={downloading.length > 0}
              onShowHidden={toggleHidden}
            />
          }
        />
      )}
    </section>
  );
}
