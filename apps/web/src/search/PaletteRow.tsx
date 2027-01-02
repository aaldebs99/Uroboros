import type { PreviewEntry } from "@uroboros/contract";
import {
  Check,
  Download,
  ExternalLink,
  Film,
  Globe,
  LoaderCircle,
  Radio,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { Fragment, type MouseEvent, type ReactNode, useState } from "react";

import { Tooltip } from "@/components/ui/tooltip";
import { formatDuration } from "@/downloads/format";
import { keyHint } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { matchLabel, MatchSnippet } from "@/library/MatchLine";
import { listedHits, markedIn, stillOf } from "@/library/searchHits";
import { VideoThumbnail } from "@/library/VideoTile";

import type { PaletteOption } from "./paletteOptions";
import type { ResultState } from "./useYouTubeSearch";

const iconBox =
  "grid size-9 shrink-0 place-items-center rounded-full bg-raised text-muted-foreground";

function Lines({
  title,
  meta,
  extra = null,
}: {
  title: ReactNode;
  meta: ReactNode[];
  /** A line under the meta (a search match's words). */
  extra?: ReactNode;
}) {
  const line = meta.filter((part) => part !== null && part !== "");
  return (
    <span className="grid min-w-0 flex-1">
      <span className="line-clamp-2 font-medium">{title}</span>
      {line.length === 0 ? null : (
        <span className="truncate text-xs text-muted-foreground tabular-nums">
          {line.map((part, i) => (
            <Fragment key={i}>
              {i === 0 ? null : " · "}
              {part}
            </Fragment>
          ))}
        </span>
      )}
      {extra === null ? null : (
        <span className="truncate text-xs text-muted-foreground">{extra}</span>
      )}
    </span>
  );
}

/**
 * A result's thumbnail from the site itself. The app's content policy may refuse a remote image,
 * so a refused or broken one falls back to the film glyph.
 */
function RemoteThumbnail({ url }: { url: string | null }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="relative grid aspect-video w-20 shrink-0 place-items-center overflow-hidden rounded-[0.5rem] bg-raised max-md:row-span-2 md:w-24">
      {url === null || broken ? (
        <Film className="size-5 text-muted-foreground" aria-hidden />
      ) : (
        <img
          src={url}
          alt=""
          loading="lazy"
          className="size-full object-cover"
          onError={() => {
            setBroken(true);
          }}
        />
      )}
    </span>
  );
}

/** A row's own button, for a pointer: round, quiet until pointed at; a full touch target on a phone. */
const rowButton =
  "grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-raised hover:text-foreground max-md:size-11";

/** What a row's button does and the key that does it too (paletteKeys.ts), for its tooltip. */
function KeyTip({ label, letter }: { label: string; letter: string }) {
  return (
    <span className="flex items-center gap-2">
      {label}
      <kbd className="font-sans opacity-70">{keyHint(letter)}</kbd>
    </span>
  );
}

/** A row's own button's click, which the row's (a download) stays out of. */
const only = (act: () => void) => (event: MouseEvent) => {
  event.stopPropagation();
  act();
};

function ResultState({ state }: { state: ResultState }) {
  if (state === "queueing") {
    return (
      <LoaderCircle className="mx-2 size-4.5 animate-spin text-muted-foreground" aria-hidden />
    );
  }
  return state === "queued" ? (
    <span className="flex items-center gap-1 px-1 text-xs font-medium text-success">
      <Check className="size-4" aria-hidden /> Queued
    </span>
  ) : (
    <span className="px-1 text-xs text-muted-foreground">In your library</span>
  );
}

/**
 * A YouTube result's buttons: Stream, Download (until chosen, then where it stands) and Open on
 * YouTube, each naming its key in a tooltip. They are for a pointer: keyboards act from the field,
 * with Enter or those keys.
 */
function ResultEnd({
  result,
  state,
  streaming,
  onStream,
  onDownload,
}: {
  result: PreviewEntry;
  state: ResultState | undefined;
  streaming: boolean;
  onStream: (url: string) => void;
  onDownload: () => void;
}) {
  return (
    // On a phone, a line of its own under the words (OptionList), its first glyph in line with them.
    <span className="flex shrink-0 items-center max-md:col-start-2 max-md:-ml-3.25">
      <Tooltip label={<KeyTip label="Stream" letter="S" />}>
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          aria-label="Stream"
          className={rowButton}
          onClick={only(() => {
            onStream(result.url);
          })}
        >
          {streaming ? (
            <LoaderCircle className="size-4.5 animate-spin" />
          ) : (
            <Radio className="size-4.5" />
          )}
        </button>
      </Tooltip>
      {state === undefined ? (
        <Tooltip label={<KeyTip label="Download" letter="D" />}>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            aria-label="Download"
            className={cn(rowButton, "text-primary hover:text-primary")}
            onClick={only(onDownload)}
          >
            <Download className="size-4.5" />
          </button>
        </Tooltip>
      ) : (
        <ResultState state={state} />
      )}
      <Tooltip label={<KeyTip label="Open on YouTube" letter="O" />}>
        <a
          href={result.url}
          target="_blank"
          rel="noreferrer"
          tabIndex={-1}
          aria-hidden
          aria-label="Open on YouTube"
          className={rowButton}
          onClick={(event) => {
            event.stopPropagation();
          }}
        >
          <ExternalLink className="size-4" />
        </a>
      </Tooltip>
    </span>
  );
}

/** The key a highlighted action row also answers to (paletteKeys.ts); spoken through the row's
 * `aria-keyshortcuts` instead. Phones have no such keys. */
function KeyCap({ letter }: { letter: string }) {
  return (
    <kbd
      aria-hidden
      className="shrink-0 rounded-[0.25rem] border border-border bg-raised px-1.5 py-0.5 font-sans text-xs text-muted-foreground max-md:hidden"
    >
      {keyHint(letter)}
    </kbd>
  );
}

/** A pasted link's Download or Stream row: its glyph and words, and its key while highlighted. */
function LinkAction({
  icon: Icon,
  idle,
  busy,
  letter,
  pending,
  active,
}: {
  icon: typeof Download;
  idle: string;
  busy: string;
  letter: string;
  pending: boolean;
  active: boolean;
}) {
  return (
    <>
      <span className={iconBox}>
        {pending ? (
          <LoaderCircle className="size-4.5 animate-spin" aria-hidden />
        ) : (
          <Icon className="size-4.5" aria-hidden />
        )}
      </span>
      <span className="line-clamp-2 min-w-0 flex-1">{pending ? busy : idle}</span>
      {active && !pending ? <KeyCap letter={letter} /> : null}
    </>
  );
}

/** What one option shows: a video (in the library or on YouTube), or one of the palette's actions. */
export function PaletteRow({
  option,
  active,
  state,
  pending,
  streaming,
  onStream,
  onDownload,
}: {
  option: PaletteOption;
  /** The row is the active one (hovered, or the arrows' pick): an action row shows its key. */
  active: boolean;
  /** A YouTube result's state, once chosen. */
  state: ResultState | undefined;
  /** Its action ("Download this link", "Stream this link") is under way. */
  pending: boolean;
  /** A stream of this YouTube result is starting. */
  streaming: boolean;
  /** A YouTube result's Stream button. */
  onStream: (url: string) => void;
  /** A YouTube result's Download button. */
  onDownload: () => void;
}) {
  switch (option.kind) {
    case "entry": {
      const title = markedIn(option.entry, "title");
      const channel = markedIn(option.entry, "channel");
      const [hit] = listedHits(option.entry);
      return (
        <>
          <VideoThumbnail
            entry={option.entry}
            className="w-20 shrink-0 rounded-[0.5rem] md:w-24"
            found={stillOf(option.entry)}
          />
          {/* The thumbnail's badge says how long it is; a search match, where it matched. */}
          <Lines
            title={title === undefined ? option.entry.title : <MatchSnippet match={title} />}
            meta={[
              channel === undefined ? option.entry.channel : <MatchSnippet match={channel} />,
              hit === undefined ? null : matchLabel(hit),
            ]}
            extra={
              hit === undefined || hit.snippet.length === 0 ? null : <MatchSnippet match={hit} />
            }
          />
        </>
      );
    }
    case "result":
      return (
        <>
          <RemoteThumbnail url={option.result.thumbnailUrl} />
          <Lines
            title={option.result.title ?? option.result.id}
            meta={[option.result.uploader, formatDuration(option.result.duration)]}
          />
          <ResultEnd
            result={option.result}
            state={state}
            streaming={streaming}
            onStream={onStream}
            onDownload={onDownload}
          />
        </>
      );
    case "all":
      return (
        <>
          <span className={iconBox}>
            <Search className="size-4.5" aria-hidden />
          </span>
          <span className="line-clamp-2 min-w-0 flex-1">
            See all results for “{option.query}” in your library
          </span>
        </>
      );
    case "youtube":
      return (
        <>
          <span className={iconBox}>
            <Globe className="size-4.5" aria-hidden />
          </span>
          <span className="line-clamp-2 min-w-0 flex-1">Search YouTube for “{option.query}”</span>
        </>
      );
    case "download":
      return (
        <LinkAction
          icon={Download}
          idle="Download this link"
          busy="Downloading…"
          letter="D"
          pending={pending}
          active={active}
        />
      );
    case "format":
      return (
        <>
          <span className={iconBox}>
            <SlidersHorizontal className="size-4.5" aria-hidden />
          </span>
          <span className="line-clamp-2 min-w-0 flex-1">Choose a format…</span>
        </>
      );
    case "stream":
      return (
        <LinkAction
          icon={Radio}
          idle="Stream this link"
          busy="Starting the stream…"
          letter="S"
          pending={pending}
          active={active}
        />
      );
  }
}
