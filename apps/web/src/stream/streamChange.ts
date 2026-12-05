import type { StreamView } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

import { jumpStream, streamKey, switchStreamQuality, useStreamErrorText } from "@/api/streams";
import { notify } from "@/components/ui/sonner";
import { formatDuration } from "@/downloads/format";

import type { QualityOption } from "./streamQualities";

/**
 * What a stream's page waits on after asking (docs/streams.md): a video on demand's jump or
 * quality switch, until its new period plays; a live stream's switch, until the view moved to the
 * pull at the new height, or why it couldn't.
 */
export interface StreamChange {
  /** What the page says meanwhile: "Jumping to 30:00…", "Switching to 480p…". */
  text: string;
  /** A switch's, for its failure: what it switched to. */
  switchedTo: string | null;
  /** The period and pull playing when it was asked for: another playing means it landed. */
  from: { period: number; streamId: string | null };
  /** Whether the server answered, and so whether the view says a live switch still waits. */
  answered: boolean;
}

type Settled = "waiting" | "landed" | "failed";

/** Where a change stands, as the view says now. */
export function settledOf(change: StreamChange, view: StreamView): Settled {
  if ((view.period?.n ?? 0) !== change.from.period) return "landed";
  if (view.streamId !== change.from.streamId) return "landed";
  const liveSwitch = change.switchedTo !== null && view.mode === "live";
  if (!liveSwitch || !change.answered || view.switching !== null) return "waiting";
  return view.switchError === null ? "landed" : "failed";
}

/** The view's period and pull, which a change landing moves. */
const fromOf = (view: StreamView) => ({ period: view.period?.n ?? 0, streamId: view.streamId });

/**
 * A stream's jumps and quality switches: sent, shown until they land (`useSettled`), or why they
 * failed, in a toast. Each is asked for against the view as the page last heard it.
 */
export function useStreamChange(id: string) {
  const streamError = useStreamErrorText();
  const client = useQueryClient();
  const [change, setChange] = useState<StreamChange | null>(null);
  const send = (c: Omit<StreamChange, "answered">, ask: () => Promise<StreamView>) => {
    setChange({ ...c, answered: false });
    ask()
      .then((next) => {
        client.setQueryData(streamKey(id), next);
        setChange((now) => (now === null ? null : { ...now, answered: true }));
      })
      .catch((err: unknown) => {
        setChange(null);
        notify.error(streamError(err));
      });
  };
  const clear = useCallback(() => {
    setChange(null);
  }, []);
  return {
    change,
    clear,
    jump: (view: StreamView, at: number) => {
      const text = `Jumping to ${formatDuration(at)}…`;
      send({ text, switchedTo: null, from: fromOf(view) }, () => jumpStream(id, at));
    },
    switchTo: (view: StreamView, option: QualityOption, at?: number) => {
      const text = `Switching to ${option.label}…`;
      send({ text, switchedTo: option.label, from: fromOf(view) }, () =>
        switchStreamQuality(id, {
          quality: option.value,
          videoCodecs: option.videoCodecs,
          ...(at === undefined ? {} : { at }),
        }),
      );
    },
  };
}

/** Ends the change once the view says it landed, saying why a live switch failed. */
export function useSettled(c: ReturnType<typeof useStreamChange>, view: StreamView | undefined) {
  const { change, clear } = c;
  useEffect(() => {
    if (change === null || view === undefined) return;
    const settled = settledOf(change, view);
    if (settled === "waiting") return;
    clear();
    if (settled === "failed") {
      notify.error(`Couldn't switch to ${change.switchedTo ?? ""}: ${view.switchError ?? ""}`);
    }
  }, [change, view, clear]);
}
