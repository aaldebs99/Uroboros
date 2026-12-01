import type { StreamView } from "@uroboros/contract";
import { ApiError } from "../api/errors.ts";
import type { DownloadContext } from "../downloads/dispatch.ts";
import type { MediaStore } from "../storage/index.ts";
import type { StreamBus } from "./bus.ts";
import { streamProgress } from "./parts.ts";
import { toStreamView, type ViewRow, viewersOf } from "./views.ts";

/** What the streams' routes need (docs/streams.md): the queues, and storage for the parts. */
export interface StreamContext extends DownloadContext {
  store: MediaStore;
  /** Stored parts and pieces heard from every replica, for held playlist requests (none: they look). */
  bus?: StreamBus;
  /** How long a held low-latency playlist request waits, in ms (unset: `PART_HOLD_BACK`). */
  holdMs?: number;
}

/** Streams need queues and storage; `gen` and tests without them get 503. */
export function need(ctx: StreamContext | undefined): StreamContext {
  if (ctx === undefined) throw new ApiError("unavailable", "streams are not available");
  return ctx;
}

/** A view as the contract has it, with its stream's progress and viewers once linked. */
export async function present(ctx: StreamContext, row: ViewRow): Promise<StreamView> {
  if (row.stream_id === null || row.mode === null) {
    return toStreamView(row, { viewers: 0, period: null, pulled: null });
  }
  const progress = await streamProgress(ctx.db, row.stream_id, row.mode);
  return toStreamView(row, { ...progress, viewers: await viewersOf(ctx.db, row.stream_id) });
}
