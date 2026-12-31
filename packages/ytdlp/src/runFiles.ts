import type { RunFiles, YtDlpOptions } from "./args.ts";
import { withCookies } from "./cookies.ts";
import { withNetrc } from "./netrc.ts";

/** Runs `fn` with the run's private cookies file and `.netrc`, both removed afterwards. */
export function withRunFiles<T>(
  options: Pick<YtDlpOptions, "cookies" | "logins">,
  fn: (files: RunFiles) => Promise<T>,
): Promise<T> {
  return withCookies(options.cookies, (cookies) =>
    withNetrc(options.logins ?? [], (netrcDir) => fn({ cookies, netrcDir })),
  );
}

/** Shorter cookie values ("en", "dark") are ordinary words, and no one's sign-in. */
const MIN_COOKIE_CHARS = 8;

/** The values in a cookies file's lines. */
function cookieValues(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.split("\t")[6] ?? "")
    .filter((value) => value.length >= MIN_COOKIE_CHARS);
}

/** The saved passwords and cookies, which the kept stderr lines must never show. */
export function secretsOf(options: Pick<YtDlpOptions, "cookies" | "logins">): string[] {
  // The longest first: blanking one that another starts with would leave the rest of that.
  return [
    ...(options.logins ?? []).map((login) => login.password),
    ...cookieValues(options.cookies ?? ""),
  ].sort((a, b) => b.length - a.length);
}
