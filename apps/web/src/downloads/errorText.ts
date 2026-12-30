import type { DownloadErrorKind } from "@uroboros/contract";

/** What each failure means, for people. Exhaustive: a new kind fails `tsc` until it has words. */
export const DOWNLOAD_ERROR_TEXT = {
  unavailable: "This video is unavailable.",
  private: "This video is private.",
  geo_blocked: "This video isn't available in the server's country.",
  age_restricted: "This video needs a signed-in, age-verified account.",
  login_required:
    "The site wants a signed-in account for this. Save your login for it under Settings › Logins.",
  login_failed: "The site refused your saved login. Check it under Settings › Logins.",
  rate_limited: "The site is limiting requests. It will retry.",
  network: "The site couldn't be reached. It will retry.",
  unsupported_url: "yt-dlp doesn't support this link.",
  unknown: "The download failed.",
  invalid_url: "That isn't an http(s) link.",
  invalid_arguments: "The format profile has an argument yt-dlp refuses.",
  cancelled: "Cancelled.",
  timed_out: "yt-dlp took too long. It will retry.",
  spawn_failed: "yt-dlp couldn't be started on the server.",
  invalid_output: "yt-dlp's output couldn't be read.",
  storage: "The file couldn't be stored.",
  not_a_feed: "That's a single video. Subscriptions follow a channel or a playlist.",
} as const satisfies Record<DownloadErrorKind, string>;

/**
 * What a failure says. A rate limit never fails anything but a try with the person's own cookies
 * (docs/downloads.md "Cookies"), so there it is their account that is limited.
 */
export const failureText = (kind: DownloadErrorKind | null): string =>
  kind === "rate_limited"
    ? "The site is limiting your account too. Wait a while before trying again."
    : DOWNLOAD_ERROR_TEXT[kind ?? "unknown"];

/**
 * What a download or a pasted link waiting out its site's rate limit says (docs/downloads.md
 * "Rate limits"): when it tries again, in the viewer's own time of day.
 */
export function rateLimitWait(retryAt: string): string {
  const at = new Date(retryAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `The site is limiting requests. Trying again at ${at}.`;
}
