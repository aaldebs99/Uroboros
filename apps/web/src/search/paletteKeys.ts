import { modKey } from "@/lib/shortcuts";

import type { PaletteOption } from "./paletteOptions";

/** What a key of the palette's does (docs/library.md "Search"). */
export type KeyAction =
  | { kind: "stream"; url: string }
  /** A YouTube result, or a pasted link's "Download this link". */
  | { kind: "download"; option: PaletteOption }
  | { kind: "open"; url: string };

type ResultOption = Extract<PaletteOption, { kind: "result" }>;
type LinkOption = Extract<PaletteOption, { kind: "download" | "stream" }>;

function resultAction(event: KeyboardEvent, option: ResultOption): KeyAction | null {
  if (modKey(event, "s")) return { kind: "stream", url: option.result.url };
  if (modKey(event, "d")) return { kind: "download", option };
  if (modKey(event, "o")) return { kind: "open", url: option.result.url };
  return null;
}

const linkRow = (options: readonly PaletteOption[], kind: LinkOption["kind"]) =>
  options.find((o): o is LinkOption => o.kind === kind);

/**
 * What Ctrl or ⌘ with S, D or O does in the palette: on a highlighted YouTube result, stream it,
 * download it or open it on YouTube; with a pasted link the library doesn't have, stream or
 * download it, whichever of its rows is highlighted. Null leaves the key to the browser.
 */
export function paletteKeyAction(
  event: KeyboardEvent,
  current: PaletteOption | undefined,
  options: readonly PaletteOption[],
): KeyAction | null {
  if (current?.kind === "result") return resultAction(event, current);
  if (modKey(event, "s")) {
    const stream = linkRow(options, "stream");
    return stream === undefined ? null : { kind: "stream", url: stream.url };
  }
  if (modKey(event, "d")) {
    const download = linkRow(options, "download");
    return download === undefined ? null : { kind: "download", option: download };
  }
  return null;
}
