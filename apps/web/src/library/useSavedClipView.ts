import type { ClipRange, SavedClip } from "@uroboros/contract";
import { useNavigate } from "@tanstack/react-router";
import { useRef } from "react";

import { useSavedClips } from "@/api/savedClips";

/** A watch page's saved clip, played on its own. */
export interface SavedClipView {
  /** The person's clips are still loading: the player starts once, as the clip. */
  pending: boolean;
  /** The saved clip playing on its own; null when none was asked for, or it is gone. */
  clip: SavedClip | null;
  /** Its range, the player's window; null for the whole video. */
  range: ClipRange | null;
  /** For the player's key: the clip's id, empty for the whole video. */
  key: string;
  /** For ItemActions: Show full video in Clip's place, Save and Share offering the clip. */
  actions: { range: ClipRange; onFullVideo: () => void } | undefined;
  /** Notes where playback is in the video, for Show full video to go on from. */
  track: (position: number) => void;
}

/**
 * The saved clip a watch page plays on its own (`?clip=<id>`, from Library › Clips;
 * docs/sharing.md#clips). Show full video goes on to the whole video from where playback is, in
 * place of the clip's page in the tab's history, so the back link still leads to Clips.
 */
export function useSavedClipView(entryId: string, clipId: string | null): SavedClipView {
  const clips = useSavedClips(clipId !== null);
  const navigate = useNavigate();
  const at = useRef<number | null>(null);
  const clip =
    clipId === null
      ? null
      : (clips.data?.find((c) => c.id === clipId && c.entry.id === entryId) ?? null);
  const range = clip === null ? null : { start: clip.start, end: clip.end };
  return {
    pending: clipId !== null && clips.isPending,
    clip,
    range,
    key: clip === null ? "" : clip.id,
    actions:
      range === null
        ? undefined
        : {
            range,
            onFullVideo: () => {
              void navigate({
                to: "/library/$entryId",
                params: { entryId },
                search: { t: Math.floor(at.current ?? range.start) },
                replace: true,
              });
            },
          },
    track: (position) => {
      at.current = position;
    },
  };
}
