import { cookiesMayHelp, type DownloadErrorKind, type UseCookiesBody } from "@uroboros/contract";

import { errorText } from "@/api/client";
import { useMyCookies, useSiteCookies } from "@/api/siteCookies";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { notify } from "@/components/ui/sonner";

/** Something of the person's that their cookies for `site` could be used for. */
export interface CookiesTarget extends UseCookiesBody {
  site: string;
  /** What the question calls it. */
  name: string;
}

/**
 * Asks before the person's cookies are used, every time (docs/downloads.md "Cookies"): `ask` opens
 * the question, which says what it risks and what it covers, and a yes tries that one again.
 * `dialog` must be rendered once by the caller.
 */
export function useAskForCookies() {
  const confirm = useConfirm();
  const use = useMyCookies();
  const ask = ({ kind, id, site, name }: CookiesTarget) => {
    const what = kind === "download" ? "video" : "link";
    const risk =
      kind === "download"
        ? "yt-dlp will download it signed in as you, and the site may ban your account for it. This covers this video only."
        : "yt-dlp will look at it signed in as you, and download it so if it is one video. The site may ban your account for it. This covers this link only.";
    confirm.ask({
      title: `Use your ${site} cookies for this ${what}?`,
      // Named, as another may have taken its place behind the question by the time it is answered.
      description: (
        <>
          <span className="mb-2 line-clamp-2 block font-medium break-words text-foreground">
            {name}
          </span>
          {risk}
        </>
      ),
      confirmLabel: "Use my cookies",
      onConfirm: () => {
        // Not `mutate`'s callbacks, which go with whoever asked: a live event often takes the button
        // away before the answer is in.
        use.mutateAsync({ kind, id }).then(
          () => {
            notify.success("Trying again with your cookies.");
          },
          (error: unknown) => {
            notify.error(errorText(error));
          },
        );
      },
    });
  };
  return { ask, dialog: confirm.dialog, busy: use.isPending };
}

/** Whether the person has cookies for `site` that open: only then is anything said of them. */
export function useHasCookies(site: string | null): boolean {
  const saved = useSiteCookies().data?.sites ?? [];
  return site !== null && saved.some((s) => s.site === site && s.state === "ok");
}

/** yt-dlp's words when YouTube has replaced the cookies it was given since they were exported. */
const REPLACED = /account cookies are no longer valid/;

/**
 * On what failed though it had the person's cookies: they would think them unused otherwise, and
 * what to do next depends on why.
 */
export function CookiesFailed({
  kind,
  site,
  lines,
}: {
  kind: DownloadErrorKind | null;
  site: string | null;
  /** yt-dlp's last lines. */
  lines: readonly string[];
}) {
  // A limited account says so itself.
  if (kind === "rate_limited") return null;
  if (!lines.some((l) => REPLACED.test(l))) {
    return (
      <p className="text-sm text-muted-foreground">
        {cookiesMayHelp(kind ?? "unknown")
          ? "Your cookies didn't get it either. They may be for another account or channel than the one that can see it."
          : "It was tried with your cookies."}
      </p>
    );
  }
  return (
    <p className="text-sm text-muted-foreground">
      {site ?? "The site"} no longer accepts these cookies: it replaces them while the browser they
      came from is still in use.{" "}
      <a
        href="https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies"
        target="_blank"
        rel="noreferrer"
        className="text-primary no-underline hover:underline focus-visible:underline focus-visible:outline-none"
      >
        How to export ones that last
      </a>
    </p>
  );
}

/** On what failed, or waits out a rate limit: a try with the person's cookies, if they saved some. */
export function TryWithCookies({
  kind,
  id,
  name,
  site,
}: Omit<CookiesTarget, "site"> & { site: string | null }) {
  const has = useHasCookies(site);
  const { ask, dialog, busy } = useAskForCookies();
  if (site === null || !has) return null;
  return (
    <>
      <Button
        variant="secondary"
        size="compact"
        className="w-fit max-md:h-11"
        disabled={busy}
        onClick={() => {
          ask({ kind, id, name, site });
        }}
      >
        Try with my cookies
      </Button>
      {dialog}
    </>
  );
}
