import { getDomain } from "tldts";

/**
 * Reading a browser's cookies file (the Netscape format yt-dlp's `--cookies` writes and reads;
 * docs/downloads.md "Cookies"). The web lists a file's sites with it, so only those the person
 * picks leave their device, and the server reads what it is sent with it again.
 */

/** Hosts that are another site's own, cookies and links alike. */
const ALIASES: Readonly<Record<string, string>> = {
  "youtu.be": "youtube.com",
  "youtube-nocookie.com": "youtube.com",
  "twitter.com": "x.com",
  "fb.watch": "facebook.com",
};

/**
 * The site a host or a cookie's domain belongs to: its registered name by the public suffix list,
 * without subdomains (`.www.youtube.com` is `youtube.com`, `www.bbc.co.uk` `bbc.co.uk`), and a
 * site's other names under its first. An address, or a name of one label, is its own.
 */
export function cookieSite(host: string): string {
  const bare = host.toLowerCase().replace(/^\.+|\.+$/g, "");
  const site = getDomain(bare, { allowPrivateDomains: true }) ?? bare;
  return ALIASES[site] ?? site;
}

/** The site whose cookies a link takes, or null for text that is no link. */
export function linkSite(url: string): string | null {
  try {
    const host = new URL(url).hostname;
    return host === "" ? null : cookieSite(host);
  } catch {
    return null;
  }
}

/** One site's cookies out of a file, as a cookies file of their own. */
export interface CookiesOfSite {
  site: string;
  count: number;
  text: string;
}

const HEADER = "# Netscape HTTP Cookie File";
/** How the format marks a cookie scripts can't read, before its domain. */
const HTTP_ONLY = "#HttpOnly_";
const DOMAIN = /^\.?[a-z\d_](?:[a-z\d_-]*[a-z\d_])?(?:\.[a-z\d_](?:[a-z\d_-]*[a-z\d_])?)*$/i;
const FLAG = /^(?:TRUE|FALSE)$/;
/** Seconds since the epoch; some exporters write a fraction, or nothing for a session's cookie. */
const EXPIRES = /^(\d{1,12})(?:\.\d+)?$/;

/** When a cookie ends as yt-dlp takes it, "0" for a session's; null when past, or no time at all. */
function until(expires: string, now: number): string | null {
  const seconds = expires === "" ? "0" : EXPIRES.exec(expires)?.[1];
  if (seconds === undefined) return null;
  return Number(seconds) === 0 || Number(seconds) * 1000 > now ? seconds : null;
}

/** A line's cookie, written as yt-dlp takes it; null for a comment, a bad line or one past its time. */
function cookieLine(raw: string, now: number): { domain: string; line: string } | null {
  const httpOnly = raw.startsWith(HTTP_ONLY);
  const fields = (httpOnly ? raw.slice(HTTP_ONLY.length) : raw).split("\t");
  if (fields.length !== 7 || fields.some((f) => /\p{Cc}/u.test(f))) return null;
  const [domain = "", subdomains = "", path = "", secure = "", expires = "", ...pair] = fields;
  if (!DOMAIN.test(domain) || !path.startsWith("/")) return null;
  if (!FLAG.test(subdomains) || !FLAG.test(secure)) return null;
  const ends = until(expires, now);
  if (ends === null) return null;
  const line = [domain, subdomains, path, secure, ends, ...pair].join("\t");
  return { domain, line: httpOnly ? `${HTTP_ONLY}${line}` : line };
}

/**
 * The cookies in a file, by site and in the sites' order: every line checked and written anew, so
 * nothing else in the file is kept, and none past its time. Empty for a file of another kind.
 */
export function readCookiesFile(text: string, now = Date.now()): CookiesOfSite[] {
  const bySite = new Map<string, string[]>();
  for (const raw of text.split(/\r?\n/)) {
    const cookie = cookieLine(raw, now);
    if (cookie === null) continue;
    const site = cookieSite(cookie.domain);
    const lines = bySite.get(site);
    if (lines === undefined) bySite.set(site, [cookie.line]);
    else lines.push(cookie.line);
  }
  return [...bySite]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([site, lines]) => ({
      site,
      count: lines.length,
      text: `${HEADER}\n${lines.join("\n")}\n`,
    }));
}
