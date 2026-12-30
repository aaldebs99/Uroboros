import type { LibraryItem } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import {
  CloudDownload,
  Eye,
  EyeOff,
  ExternalLink,
  Pencil,
  Pin,
  RefreshCw,
  Trash2,
} from "lucide-react";

import { errorText } from "@/api/client";
import { refetchEntry, refetchSkipSegments, setKept, setWatched } from "@/api/library";
import type { MenuAction } from "@/components/ui/responsive-menu";
import { notify } from "@/components/ui/sonner";

/** What a video's ⋮ menu needs to know: the watch page's item has it, and so has a library tile. */
export type MenuEntry = Pick<
  LibraryItem,
  | "id"
  | "progress"
  | "kept"
  | "subscription"
  | "sharedBy"
  | "webpageUrl"
  | "sponsorSegmentsRefetchable"
  | "refetchable"
>;

const fail = (err: unknown) => {
  notify.error(errorText(err));
};

/**
 * Keep, on the person's own entry from a subscription whose retention could remove it: with none,
 * the subscription keeps every video and Keep would change nothing.
 */
const offersKeep = (entry: MenuEntry) =>
  entry.sharedBy === null && entry.subscription?.hasRetention === true;

/**
 * A video's ⋮ menu rows, the watch page's and a library tile's alike (docs/library.md): Mark as
 * watched and Mark as unwatched, the current one checked (neither on a video started but not
 * finished). Mark as unwatched forgets where the person was and starts the video over
 * (`onStartOver` takes an open player back to the start, paused, so it doesn't save the old place
 * again). Keep, checked while kept, where it matters; Edit details where the person may edit them
 * (`onEdit`); Open on original site; Refresh SponsorBlock segments on the owner's video whose file
 * allows it (docs/automation.md#sponsorblock), whose outcome the live stream's toast reports
 * (`LiveEvents`); Refetch on the owner's video from a site, which fetches it again as a new version
 * (docs/library.md "Versions"); and, last and in danger text, Delete this version on the watch
 * page's entry with more than one (`onDeleteVersion`) and Remove (`onRemove`), which both ask first.
 */
export function useEntryActions(
  entry: MenuEntry,
  {
    onStartOver,
    onEdit,
    onDeleteVersion,
    onRemove,
  }: {
    /** Mark as unwatched: an open player goes back to the start. */
    onStartOver?: (() => void) | undefined;
    /** Edit details: opens its dialog; none where the person may not edit them. */
    onEdit?: (() => void) | undefined;
    /** Delete this version: asks, then removes the version playing; none with only one. */
    onDeleteVersion?: (() => void) | undefined;
    /** Remove: asks, then removes the entry; none on a video shared with the person. */
    onRemove?: (() => void) | undefined;
  },
): MenuAction[] {
  const client = useQueryClient();
  // Every library listing and the item alike: a tile's checks follow as the watch page's do.
  const refresh = () => client.invalidateQueries({ queryKey: ["api", "library"] });
  const watched = entry.progress?.watched ?? false;
  /** Unwatched with nowhere to forget: picking Mark as unwatched would change nothing. */
  const fresh = !watched && (entry.progress?.position ?? 0) <= 0;
  const markWatched = (to: boolean) => () => {
    if (to ? watched : fresh) return;
    if (!to) onStartOver?.();
    setWatched(entry.id, to).then(refresh).catch(fail);
  };
  const actions: MenuAction[] = [
    { label: "Mark as watched", icon: Eye, checked: watched, onSelect: markWatched(true) },
    { label: "Mark as unwatched", icon: EyeOff, checked: fresh, onSelect: markWatched(false) },
  ];
  if (offersKeep(entry)) {
    actions.push({
      label: "Keep",
      icon: Pin,
      checked: entry.kept,
      separated: true,
      onSelect: () => {
        setKept(entry.id, !entry.kept).then(refresh).catch(fail);
      },
    });
  }
  const more: MenuAction[] = [];
  if (onEdit !== undefined) more.push({ label: "Edit details", icon: Pencil, onSelect: onEdit });
  if (entry.webpageUrl !== null) {
    more.push({
      label: "Open on original site",
      icon: ExternalLink,
      href: entry.webpageUrl,
      external: true,
    });
  }
  if (entry.sponsorSegmentsRefetchable) {
    more.push({
      label: "Refresh SponsorBlock segments",
      icon: RefreshCw,
      onSelect: () => {
        refetchSkipSegments(entry.id)
          .then(() => {
            notify.info("Fetching SponsorBlock segments");
          })
          .catch(fail);
      },
    });
  }
  if (entry.refetchable) {
    more.push({
      label: "Refetch",
      icon: CloudDownload,
      onSelect: () => {
        refetchEntry(entry.id)
          .then(() => {
            notify.info("Fetching a new version", {
              detail: "It plays here once it's downloaded; the one before stays a version.",
            });
          })
          .catch(fail);
      },
    });
  }
  const [first, ...rest] = more;
  if (first !== undefined) actions.push({ ...first, separated: true }, ...rest);
  if (onDeleteVersion !== undefined) {
    actions.push({
      label: "Delete this version",
      icon: Trash2,
      destructive: true,
      separated: true,
      onSelect: onDeleteVersion,
    });
  }
  if (onRemove !== undefined) {
    actions.push({
      label: "Remove",
      icon: Trash2,
      destructive: true,
      separated: true,
      onSelect: onRemove,
    });
  }
  return actions;
}
