import { type ClipRange, SavedClip, SaveClipAnswer } from "@uroboros/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { deleteJson, getJson, patchJson, postJson } from "./client";

/**
 * Saved clips (docs/sharing.md#clips): ranges of the person's own videos, kept to open again from
 * Library › Clips.
 */
export const savedClipsKey = ["api", "library", "clips"] as const;

const clipPath = (id: string) => `/api/library/clips/${encodeURIComponent(id)}`;

/** The person's clips, newest first; `enabled` false asks nothing yet. */
export function useSavedClips(enabled = true) {
  return useQuery({
    queryKey: savedClipsKey,
    enabled,
    queryFn: ({ signal }) => getJson("/api/library/clips", z.array(SavedClip), { signal }),
  });
}

/** Saves `range` of the person's own entry; `created` false when it was saved already. */
export const saveClip = (entryId: string, range: ClipRange) =>
  postJson(`/api/library/${encodeURIComponent(entryId)}/clips`, SaveClipAnswer, range);

/** Names a clip, apart from its video's title; null goes back to the title. */
export const renameClip = (id: string, name: string | null) =>
  patchJson(clipPath(id), SavedClip, { name });

export const removeClip = (id: string) => deleteJson(clipPath(id));

/**
 * Keeps a clip the person just shared (copying the whole video's link or address at it), for
 * Library › Clips. Best effort: the share is the person's aim, so a failed save says nothing.
 */
export function useKeepClip(): (entryId: string, range: ClipRange) => void {
  const client = useQueryClient();
  return (entryId, range) => {
    saveClip(entryId, range)
      .then(() => client.invalidateQueries({ queryKey: savedClipsKey }))
      .catch(() => undefined);
  };
}
