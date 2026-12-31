import type { DownloadErrorKind, UseCookiesBody } from "@uroboros/contract";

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
        use.mutate(
          { kind, id },
          {
            onSuccess: () => {
              notify.success("Trying again with your cookies.");
            },
            onError: (error) => {
              notify.error(errorText(error));
            },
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

/** On what failed though it had the person's cookies: they would think them unused otherwise. */
export function CookiesFailed({ kind }: { kind: DownloadErrorKind | null }) {
  // A limited account says so itself.
  if (kind === "rate_limited") return null;
  return (
    <p className="text-sm text-muted-foreground">
      Your cookies didn't get it either. They may be out of date, or your account can't see it.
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
