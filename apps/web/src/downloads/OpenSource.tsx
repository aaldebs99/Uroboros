import { ExternalLink } from "lucide-react";

import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * The way to a download's, a playlist's or a pasted link's own page, in a new tab: a small icon
 * beside where it comes from. Nothing for what is no web page: a site may give yt-dlp a bare id for
 * a playlist's video.
 */
export function OpenSource({
  url,
  name,
  className,
}: {
  url: string;
  name: string;
  className?: string;
}) {
  if (!/^https?:\/\//i.test(url)) return null;
  return (
    <Tooltip label="Open on the site">
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label={`Open ${name} on its site`}
        // 1rem to see, 2.75rem to hit.
        className={cn(
          "relative inline-grid size-4 shrink-0 place-items-center rounded-[0.25rem] text-muted-foreground transition-colors after:absolute after:-inset-3.5 hover:text-foreground focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:outline-none",
          className,
        )}
      >
        <ExternalLink className="size-3.5" aria-hidden />
      </a>
    </Tooltip>
  );
}

/** A line of text with the same at its end, kept with the last word: never on a line of its own. */
export function TextThenSource({ text, ...source }: { text: string; url: string; name: string }) {
  const last = text.lastIndexOf(" ") + 1;
  return (
    <>
      {text.slice(0, last)}
      <span className="whitespace-nowrap">
        {text.slice(last)}
        <OpenSource {...source} className="ml-1.5 align-[-0.1875rem]" />
      </span>
    </>
  );
}
