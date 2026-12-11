import { useEffect } from "react";

/** Ctrl or ⌘ with `letter` (either case), and neither Shift nor Alt. */
export function modKey(
  event: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "key">,
  letter: string,
): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === letter.toLowerCase()
  );
}

/** Ctrl+K, or ⌘K on a Mac: opens the search palette, or closes it again. */
export function isPaletteShortcut(event: KeyboardEvent): boolean {
  return modKey(event, "k") && !event.repeat;
}

const onMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent);

/** Ctrl or ⌘ with `letter`, as this platform's keyboard writes it: "Ctrl S", or "⌘S" on a Mac. */
export const keyHint = (letter: string) => (onMac() ? `⌘${letter}` : `Ctrl ${letter}`);

/** The palette's shortcut, for the hint in the top bar's search. */
export const paletteHint = () => keyHint("K");

/** A dialog, drawer or confirmation is open: the shortcut leaves it alone. */
const dialogOpen = () =>
  document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"]') !== null;

/**
 * Listens for the palette's shortcut anywhere in the app, typing in a field included. It always
 * keeps the key from the browser (whose own Ctrl+K searches the web), then closes the palette if
 * it is open, or opens it unless something else holds the screen.
 */
export function usePaletteShortcut(open: boolean, setOpen: (open: boolean) => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isPaletteShortcut(event)) return;
      event.preventDefault();
      if (open) setOpen(false);
      else if (!dialogOpen()) setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, [open, setOpen]);
}
