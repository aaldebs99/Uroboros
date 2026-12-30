import type { EntryVersion } from "@uroboros/contract";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

import { errorText } from "@/api/client";
import { exportsKey } from "@/api/exports";
import { itemKey, setVersion } from "@/api/library";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { notify } from "@/components/ui/sonner";

import { LabeledTitle } from "./SponsorLabel";

/** When a version was fetched, in the viewer's own words and time zone: "Dec 30, 2026, 2:05 PM". */
export const fetchedWhen = (iso: string) =>
  new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

/**
 * After the version playing changed: the item again (its file, its URLs), and the copies to save,
 * since one cut from the version before isn't current now and Save mustn't hand it out.
 */
export const versionChanged = (client: QueryClient, entryId: string) =>
  Promise.all([
    client.invalidateQueries({ queryKey: itemKey(entryId) }),
    client.invalidateQueries({ queryKey: exportsKey }),
  ]);

/** A version's resolution, "1080p", or nothing for a file without video. */
const resolution = (v: EntryVersion) => (v.height === null ? null : `${String(v.height)}p`);

/**
 * The watch page's title (docs/library.md "Versions"): with more than one version of the person's
 * own entry, a menu of them, newest first, each its title with when it was fetched below it, the
 * one playing checked; picking another plays it. Otherwise the plain title.
 */
export function VersionTitle({
  entryId,
  title,
  versions,
  label,
}: {
  entryId: string;
  title: string;
  versions: readonly EntryVersion[];
  /** The whole-video label's pill, before the title. */
  label: ReactNode;
}) {
  const client = useQueryClient();
  const current = versions.find((v) => v.current);
  if (versions.length < 2 || current === undefined)
    return <LabeledTitle title={title} label={label} />;
  const pick = (id: string) => {
    if (id === current.id) return;
    setVersion(entryId, id)
      .then(() => versionChanged(client, entryId))
      .catch((err: unknown) => {
        notify.error(errorText(err));
      });
  };
  return (
    <div className="flex items-start gap-2.5">
      {label}
      {/* Filling the row: the menu button inside would otherwise size it to its narrowest. */}
      <h1 className="min-w-0 flex-1 text-xl font-bold">
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`${title}: ${String(versions.length)} versions`}
            className="group -mx-1 inline-flex max-w-full cursor-pointer items-start gap-1 rounded-[0.625rem] px-1 text-left outline-none hover:bg-raised focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45"
          >
            <span className="min-w-0">{title}</span>
            <ChevronDown
              aria-hidden
              className="mt-1 size-5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
            />
          </DropdownMenuTrigger>
          {/* However many versions there are, the list scrolls within the window. */}
          <DropdownMenuContent
            align="start"
            className="max-h-(--radix-dropdown-menu-content-available-height) max-w-[min(32rem,calc(100vw-2rem))] overflow-y-auto"
          >
            <DropdownMenuLabel>Versions</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={current.id} onValueChange={pick}>
              {versions.map((v) => (
                <DropdownMenuRadioItem key={v.id} value={v.id} className="items-start">
                  <span className="grid min-w-0 gap-0.5">
                    <span className="line-clamp-2 font-medium">{v.title ?? title}</span>
                    <span className="text-xs text-muted-foreground">
                      {[fetchedWhen(v.fetchedAt), resolution(v)].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </h1>
    </div>
  );
}
