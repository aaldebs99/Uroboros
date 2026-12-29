import { LoaderCircle } from "lucide-react";

import { useInMini } from "@/playback/context";

/**
 * On phones the player runs edge to edge, as the library's thumbnails do: across the page's 1rem
 * gutter (every page that plays it has one: a video's, a public link's, a stream's), its corners only from md up (`Player`,
 * `SessionPlayer`). No full width, which would keep the page's width and only shift it left.
 */
export const PLAYER_BLEED = "max-md:-mx-4";

/** `PLAYER_BLEED` on a page; nothing in the mini player, which has no gutter to cross. */
export const usePlayerBleed = () => (useInMini() ? "" : PLAYER_BLEED);

/**
 * Where the player will be, while what it plays loads; with `text`, a spinner and what it waits on
 * (a stream's page while its link is checked or its first part comes).
 */
export function PlayerPlaceholder({ text }: { text?: string } = {}) {
  const mini = useInMini();
  const bleed = usePlayerBleed();
  return (
    <div
      aria-busy="true"
      className={`${bleed} flex aspect-video flex-col items-center justify-center gap-3 bg-raised text-muted-foreground md:rounded-[0.75rem]`}
    >
      {text === undefined ? null : (
        <>
          <LoaderCircle className="size-6 animate-spin" aria-hidden />
          {/* The mini player has no room for it, and says it beside the picture. */}
          {mini ? null : <p>{text}</p>}
        </>
      )}
    </div>
  );
}
