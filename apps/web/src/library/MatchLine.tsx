import type { SearchHit } from "@uroboros/contract";
import { Link } from "@tanstack/react-router";
import { Fragment } from "react";

import { formatDuration } from "@/downloads/format";
import { cn } from "@/lib/utils";

/** "Chapter · 1:00", "Captions · 0:30" or "Description": where a search matched. */
export function matchLabel(match: SearchHit): string {
  const at = match.start === null ? "" : ` · ${formatDuration(match.start)}`;
  switch (match.in) {
    case "title":
      return "Title";
    case "channel":
      return "Channel";
    case "chapter":
      return `Chapter${at}`;
    case "picture":
      return `In the picture${at}`;
    case "description":
      return "Description";
    case "captions":
      return `Captions${at}`;
  }
}

/**
 * The words around a match, the searched ones marked: a tint that shows on the page and on the
 * palette's active row (`bg-accent`) alike.
 */
export function MatchSnippet({ match }: { match: SearchHit }) {
  return (
    <>
      {match.snippet.map((part, i) =>
        part.mark ? (
          <mark key={i} className="rounded-[0.125rem] bg-primary/15 text-foreground">
            {part.text}
          </mark>
        ) : (
          <Fragment key={i}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}

/**
 * One place a search matched, under a tile's details (docs/library.md "Search"): a muted line with
 * the place and the words around it (a picture has none). A chapter, caption or picture match links
 * to its moment (`?t=`).
 */
export function MatchLine({
  entryId,
  match,
  className,
}: {
  entryId: string;
  match: SearchHit;
  className?: string;
}) {
  const body = (
    <>
      <span className="font-medium">{matchLabel(match)}</span>
      {match.snippet.length === 0 ? null : (
        <>
          {" · "}
          <MatchSnippet match={match} />
        </>
      )}
    </>
  );
  const line = cn("line-clamp-2", className);
  return match.start === null ? (
    <p className={line}>{body}</p>
  ) : (
    <Link
      to="/library/$entryId"
      params={{ entryId }}
      search={{ t: Math.floor(match.start) }}
      className={cn(
        line,
        "hover:text-foreground hover:underline focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:outline-none",
      )}
    >
      {body}
    </Link>
  );
}
