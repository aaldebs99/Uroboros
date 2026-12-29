import type { NowPlaying } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useContext, useEffect, useRef, useState } from "react";

import { clearPlaying, getPlaying, playingKey, usePlaying } from "@/api/nowPlaying";
import { leaveStream, startStream, useStreamErrorText } from "@/api/streams";
import { notify } from "@/components/ui/sonner";

import { PlaybackContext } from "./context";
import { deviceId, leftPlaying } from "./device";
import { type PlaybackSource, searchOf } from "./source";

/**
 * Whether this tab offers `playing`: another device's, unless this browser left it paused. This
 * browser's own only when it was there as the tab loaded (`atLoad`, a reload), so a tab beside the
 * one that plays doesn't show it too.
 */
export function offered(
  playing: NowPlaying,
  here: { device: string; left: string | null; atLoad: string | null },
): boolean {
  if (playing.id === here.left) return false;
  return playing.deviceId !== here.device || playing.id === here.atLoad;
}

/** The source that goes on with it: the entry at its place, or a new stream of its link there. */
async function sourceOf(playing: NowPlaying): Promise<PlaybackSource> {
  const { source, position } = playing;
  if (source.kind === "item") {
    return {
      kind: "item",
      entryId: source.entryId,
      startAt: position,
      queue: null,
      savedClipId: null,
    };
  }
  const view = await startStream({
    url: source.url,
    ...(source.live ? {} : { from: position }),
  });
  return { kind: "stream", viewId: view.id };
}

/**
 * What the person plays, or left, on another device, to go on with here (docs/library.md "Mini
 * player"): offered while nothing plays in this tab and the mini player is on (`open`). Going on with
 * it takes a moment, and is off once it is closed, or another watch page (`watching`) opens.
 */
export function useOffer(open: boolean, watching: boolean) {
  const playback = useContext(PlaybackContext);
  const client = useQueryClient();
  const navigate = useNavigate();
  const streamError = useStreamErrorText();
  const { data } = usePlaying(open);
  const [atLoad, setAtLoad] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  /** The latest press to go on with it: an earlier one, or one called off since, does nothing. */
  const asked = useRef(0);
  useEffect(() => {
    if (watching || !open) asked.current++;
  }, [watching, open]);
  // Once this tab has played, nothing of this browser's own is from before it loaded.
  if (atLoad === undefined && (!open || data !== undefined)) setAtLoad(data?.id ?? null);
  // What it knew is old by the time this tab stops playing: it asks again then.
  useEffect(() => {
    if (!open) void client.resetQueries({ queryKey: playingKey, exact: true });
  }, [open, client]);
  const here = { device: deviceId(), left: leftPlaying(), atLoad: atLoad ?? null };
  const offer = open && data != null && offered(data, here) ? data : null;
  const forget = () => {
    client.setQueryData(playingKey, null);
  };
  return {
    offer,
    busy,
    /** Goes on with it here, from where it is by now: in the mini player, or on its page. */
    resume: (where: "mini" | "page") => {
      if (busy) return;
      const mine = ++asked.current;
      setBusy(true);
      getPlaying()
        .then(async (now) => {
          if (asked.current !== mine) return;
          if (now === null) {
            forget();
            notify.info("That finished, or was closed on another device.");
            return;
          }
          const source = await sourceOf(now);
          if (asked.current !== mine) {
            if (source.kind === "stream") leaveStream(source.viewId);
            return;
          }
          // First here, so its page takes this player over, at this place.
          playback?.play(source);
          if (where === "mini") return;
          await (source.kind === "stream"
            ? navigate({ to: "/stream/$viewId", params: { viewId: source.viewId } })
            : navigate({
                to: "/library/$entryId",
                params: { entryId: source.entryId },
                search: searchOf(source),
              }));
        })
        .catch((err: unknown) => {
          notify.error(streamError(err));
        })
        .finally(() => {
          setBusy(false);
        });
    },
    /** Closes it on every device. */
    dismiss: () => {
      if (offer === null) return;
      asked.current++;
      forget();
      clearPlaying(offer.id).catch(() => {
        // Something else started meanwhile: that is what to offer.
        void client.invalidateQueries({ queryKey: playingKey });
      });
    },
  };
}
