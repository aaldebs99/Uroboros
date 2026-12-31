import { SITE_COOKIES_MAX_CHARS } from "@uroboros/contract";
import type { CookiesOfSite } from "@uroboros/contract/cookies";
import { useId, useState, type SubmitEvent } from "react";

import { errorText } from "@/api/client";
import { useSaveSiteCookies } from "@/api/siteCookies";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CopyLine } from "@/components/ui/copy-line";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { notify } from "@/components/ui/sonner";

const COMMAND = "yt-dlp --cookies-from-browser [browser] --cookies cookies.txt";
const WIKI = "https://github.com/yt-dlp/yt-dlp/wiki";
const NO_COOKIES = "There are no cookies in that file that are still good.";
const TOO_LARGE = "That file is too large to be a cookies file.";
const UNREADABLE =
  "That file couldn't be read. Reload the page and try again, or choose another file.";
/** Far more than a browser's every cookie. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** More sites than this get a search field. */
const FEW_SITES = 8;

const linkClasses =
  "w-fit text-primary no-underline hover:underline focus-visible:underline focus-visible:outline-none";

function WikiLink({ page, children }: { page: string; children: string }) {
  return (
    <a href={`${WIKI}/${page}`} target="_blank" rel="noreferrer" className={linkClasses}>
      {children}
    </a>
  );
}

/** Why not to, and how to get the file for whoever does anyway. */
function Warning() {
  return (
    <div className="grid gap-2">
      <Notice tone="destructive" title="DISCOURAGED!">
        <div className="grid gap-2 text-foreground">
          <p>
            Using your personal accounts and cookies leaves you susceptible to getting banned.
            <br />
            The cookies you provide are stored encrypted on the server and will never be used
            automatically. Using cookies will only ever be offered when a download attempt fails.
          </p>
          <WikiLink page="FAQ#how-do-i-pass-cookies-to-yt-dlp">Read more</WikiLink>
          <div>
            <p>To get your cookies, run </p>
            <CopyLine label="command" value={COMMAND} />
          </div>
        </div>
      </Notice>
      <p className="text-xs text-muted-foreground">
        It ends with &quot;You must provide at least one URL&quot;. That&apos;s fine: the file is
        saved. YouTube cookies exported this way soon stop working;{" "}
        <WikiLink page="Extractors#exporting-youtube-cookies">
          yt-dlp says how to get lasting ones
        </WikiLink>
        .
      </p>
    </div>
  );
}

/**
 * Reads the file here, in the browser. What reads it comes only now: it knows every domain ending
 * there is, too much to load with the page.
 */
async function sitesIn(file: File): Promise<{ sites: CookiesOfSite[]; problem: string | null }> {
  if (file.size > MAX_FILE_BYTES) return { sites: [], problem: TOO_LARGE };
  try {
    const { readCookiesFile } = await import("@uroboros/contract/cookies");
    const sites = readCookiesFile(await file.text());
    return { sites, problem: sites.length === 0 ? NO_COOKIES : null };
  } catch {
    // The file, or what reads it: a tab from before an update asks for a script that is gone.
    return { sites: [], problem: UNREADABLE };
  }
}

const countText = (n: number) => (n === 1 ? "1 cookie" : `${String(n)} cookies`);

/** The file's sites, none ticked to begin with: only those the person ticks leave this device. */
function SitePicker({
  sites,
  picked,
  disabled,
  onPick,
}: {
  sites: readonly CookiesOfSite[];
  picked: ReadonlySet<string>;
  disabled: boolean;
  onPick: (site: string, on: boolean) => void;
}) {
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLowerCase();
  const shown = sites.filter((s) => s.site.includes(wanted));
  return (
    <div className="grid gap-2">
      <p className="text-sm">
        {sites.length === 1
          ? "This file has cookies for one site. They are sent and saved only if you tick it."
          : `This file has cookies for ${String(sites.length)} sites. Only the ones you tick are sent and saved.`}
      </p>
      {sites.length > FEW_SITES ? (
        <Field
          type="search"
          label="Search sites"
          autoComplete="off"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
          }}
          onKeyDown={(e) => {
            // Or it would save what is ticked so far.
            if (e.key === "Enter") e.preventDefault();
          }}
        />
      ) : null}
      <fieldset
        aria-label="Sites in the file"
        disabled={disabled}
        className="grid max-h-56 overflow-y-auto"
      >
        {shown.map((s) => {
          const tooMuch = s.text.length > SITE_COOKIES_MAX_CHARS;
          return (
            <label
              key={s.site}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[0.625rem] px-2 text-sm hover:bg-raised"
            >
              <Checkbox
                aria-label={s.site}
                checked={picked.has(s.site)}
                disabled={tooMuch}
                onChange={(e) => {
                  onPick(s.site, e.target.checked);
                }}
              />
              <span className="min-w-0 flex-1 truncate">{s.site}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {tooMuch ? "Too large to save" : countText(s.count)}
              </span>
            </label>
          );
        })}
        {shown.length === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">No site by that name.</p>
        ) : null}
      </fieldset>
    </div>
  );
}

/** Picks the file; an outlined button, as this is nothing to encourage. */
function FileButton({
  chosen,
  disabled,
  onFile,
}: {
  chosen: boolean;
  disabled: boolean;
  onFile: (file: File) => void;
}) {
  const id = useId();
  return (
    <div>
      <input
        id={id}
        type="file"
        accept=".txt,text/plain"
        aria-label="Choose cookies.txt"
        disabled={disabled}
        className="peer sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) onFile(file);
        }}
      />
      <Button variant="secondary" asChild>
        <label
          htmlFor={id}
          className="cursor-pointer peer-disabled:pointer-events-none peer-disabled:opacity-45 peer-focus-visible:ring-[0.1875rem] peer-focus-visible:ring-ring/45"
        >
          {chosen ? "Choose another file" : "Choose cookies.txt"}
        </label>
      </Button>
    </div>
  );
}

/**
 * Adds cookies from a cookies file (docs/downloads.md "Cookies"): the warning, the file, the sites
 * in it to pick from, then Save. The file itself is read here and never sent.
 */
export function SiteCookiesDialog({ onClose }: { onClose: () => void }) {
  const save = useSaveSiteCookies();
  const [sites, setSites] = useState<readonly CookiesOfSite[]>([]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const read = async (file: File) => {
    const found = await sitesIn(file);
    setSites(found.sites);
    setPicked(new Set());
    setProblem(found.problem);
  };
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setProblem(null);
    const saved = new Set<string>();
    save.mutate(
      {
        sites: sites.filter((s) => picked.has(s.site)),
        onSaved: (site) => {
          saved.add(site);
        },
      },
      {
        onSuccess: () => {
          notify.success(`Saved your cookies for ${[...picked].join(", ")}.`);
          onClose();
        },
        onError: (error) => {
          const left = [...picked].filter((site) => !saved.has(site));
          // Of those ticked now: a file still being read as Save was pressed has none.
          setPicked((now) => new Set([...now].filter((site) => !saved.has(site))));
          const what =
            saved.size === 0
              ? "Could not save the cookies"
              : `Saved ${[...saved].join(", ")}, but not ${left.join(", ")}`;
          setProblem(`${what}: ${errorText(error)}`);
        },
      },
    );
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        // What is on its way can't be called back: it stays to say how that went.
        if (!open && !save.isPending) onClose();
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto">
        <DialogTitle>Add cookies</DialogTitle>
        <DialogDescription className="sr-only">
          Your own cookies for a site, used for a download only when you say so.
        </DialogDescription>
        <Warning />
        <form className="grid grid-cols-1 gap-3" onSubmit={submit}>
          {/* What is being saved stays as it is until it has been. */}
          <FileButton
            chosen={sites.length > 0}
            disabled={save.isPending}
            onFile={(file) => void read(file)}
          />
          {sites.length === 0 ? null : (
            <SitePicker
              sites={sites}
              picked={picked}
              disabled={save.isPending}
              onPick={(site, on) => {
                const next = new Set(picked);
                if (on) next.add(site);
                else next.delete(site);
                setPicked(next);
              }}
            />
          )}
          {picked.size === 0 ? null : (
            // Said apart from the list, which may have a ticked one out of sight.
            <p className="text-sm break-words text-muted-foreground">
              To save: {[...picked].join(", ")}
            </p>
          )}
          {problem === null ? null : (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="quiet" disabled={save.isPending}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={picked.size === 0 || save.isPending}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
