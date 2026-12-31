import { describe, expect, it } from "vitest";

import { cookieSite, linkSite, readCookiesFile } from "./cookiesFile.ts";

const NOW = Date.UTC(2026, 11, 30);
const LATER = String(Date.UTC(2027, 11, 30) / 1000);
const PAST = String(Date.UTC(2025, 0, 1) / 1000);

const line = (...fields: string[]) => fields.join("\t");
const file = (...lines: string[]) => ["# Netscape HTTP Cookie File", "", ...lines, ""].join("\n");

describe("cookieSite", () => {
  it.each([
    [".youtube.com", "youtube.com"],
    ["accounts.google.com", "google.com"],
    ["www.bbc.co.uk", "bbc.co.uk"],
    [".nicovideo.jp", "nicovideo.jp"],
    ["WWW.Example.ORG", "example.org"],
    ["www.dw.de", "dw.de"],
    // Names a service hands out are sites of their own: a browser keeps their cookies apart too.
    ["me.github.io", "me.github.io"],
    ["localhost", "localhost"],
    ["192.168.1.20", "192.168.1.20"],
    // Two names, or a short link, of one site.
    [".twitter.com", "x.com"],
    ["api.x.com", "x.com"],
    ["youtu.be", "youtube.com"],
    ["www.youtube-nocookie.com", "youtube.com"],
    ["fb.watch", "facebook.com"],
    // Every host a link can have is a name, those JavaScript's own objects have included.
    ["__proto__", "__proto__"],
    ["constructor", "constructor"],
  ])("%s is %s", (host, site) => {
    expect(cookieSite(host)).toBe(site);
  });
});

describe("linkSite", () => {
  it("is the site whose cookies a link takes, whatever its subdomain", () => {
    expect(linkSite("https://music.youtube.com/watch?v=x")).toBe("youtube.com");
    expect(linkSite("https://youtu.be/x")).toBe("youtube.com");
    expect(linkSite("https://twitter.com/a/status/1")).toBe("x.com");
    expect(linkSite("http://media.lan:8080/a.mp4")).toBe("media.lan");
  });

  it("is no site for another that only looks like it", () => {
    expect(linkSite("https://youtube.com.evil.example/watch")).toBe("evil.example");
    expect(linkSite("https://notyoutube.com/")).toBe("notyoutube.com");
    expect(linkSite("https://youtube.com@evil.example/")).toBe("evil.example");
  });

  it("is null for text that is no link", () => {
    expect(linkSite("youtube")).toBeNull();
  });
});

describe("readCookiesFile", () => {
  it("lists the file's sites with how many cookies each has, by name", () => {
    const sites = readCookiesFile(
      file(
        line(".youtube.com", "TRUE", "/", "TRUE", LATER, "SID", "abc"),
        line("#HttpOnly_.youtube.com", "TRUE", "/", "TRUE", LATER, "HSID", "def"),
        line("bank.example", "FALSE", "/", "TRUE", "0", "session", "ghi"),
      ),
      NOW,
    );
    expect(sites.map((s) => [s.site, s.count])).toEqual([
      ["bank.example", 1],
      ["youtube.com", 2],
    ]);
  });

  it("writes each site's cookies as a file of its own, with nobody else's", () => {
    const [bank, youtube] = readCookiesFile(
      file(
        line("#HttpOnly_.youtube.com", "TRUE", "/", "TRUE", LATER, "HSID", "def"),
        line("bank.example", "FALSE", "/", "TRUE", "0", "session", "ghi"),
      ),
      NOW,
    );
    expect(youtube?.text).toBe(
      `# Netscape HTTP Cookie File\n#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t${LATER}\tHSID\tdef\n`,
    );
    expect(bank?.text).not.toContain("def");
    // What it wrote reads back the same.
    expect(readCookiesFile(youtube?.text ?? "", NOW)).toEqual([youtube]);
  });

  it("reads Windows line ends, and a value left empty", () => {
    const sites = readCookiesFile(
      file(
        line(".vimeo.com", "TRUE", "/", "FALSE", LATER, "a", "1"),
        line(".vimeo.com", "TRUE", "/", "FALSE", LATER, "empty", ""),
      ).replaceAll("\n", "\r\n"),
      NOW,
    );
    expect(sites[0]).toMatchObject({ site: "vimeo.com", count: 2 });
    expect(sites[0]?.text).not.toContain("\r");
  });

  it("leaves out cookies that have expired, and keeps a session's", () => {
    const sites = readCookiesFile(
      file(
        line(".old.example", "TRUE", "/", "FALSE", PAST, "gone", "1"),
        line(".vimeo.com", "TRUE", "/", "FALSE", "0", "session", "1"),
        line(".vimeo.com", "TRUE", "/", "FALSE", "", "blank", "1"),
        line(".vimeo.com", "TRUE", "/", "FALSE", `${LATER}.523`, "fraction", "1"),
      ),
      NOW,
    );
    expect(sites.map((s) => [s.site, s.count])).toEqual([["vimeo.com", 3]]);
    // yt-dlp refuses a whole file over one time that isn't a whole number.
    expect(sites[0]?.text).toContain(`\t${LATER}\tfraction\t1\n`);
    expect(sites[0]?.text).toContain("\t0\tblank\t1\n");
  });

  it("reads each browser's own way of writing when a cookie ends", () => {
    const until = Date.UTC(2027, 11, 30);
    // yt-dlp writes a Chromium browser's as the browser keeps them: microseconds since 1601.
    const chrome = (ms: number) => String((BigInt(ms) + 11_644_473_600_000n) * 1000n);
    const sites = readCookiesFile(
      file(
        line(".youtube.com", "TRUE", "/", "TRUE", chrome(until), "LOGIN_INFO", "1"),
        line(".youtube.com", "TRUE", "/", "TRUE", chrome(Date.UTC(2025, 0, 1)), "gone", "1"),
        line(".youtube.com", "TRUE", "/", "TRUE", String(until), "milliseconds", "1"),
        line(".youtube.com", "TRUE", "/", "TRUE", LATER, "seconds", "1"),
        // The end of the year 9999, as some sites say never.
        line(".youtube.com", "TRUE", "/", "TRUE", "253402300799", "never", "1"),
      ),
      NOW,
    );
    expect(sites[0]?.count).toBe(4);
    expect(sites[0]?.text).toContain("\t253402300799\tnever\t1\n");
    // All written as the format has it, in seconds.
    for (const name of ["LOGIN_INFO", "milliseconds", "seconds"]) {
      expect(sites[0]?.text).toContain(`\t${LATER}\t${name}\t1\n`);
    }
  });

  it("makes a line's domain and its subdomains flag agree, or yt-dlp refuses the whole file", () => {
    const [site] = readCookiesFile(
      file(
        line("vimeo.com", "TRUE", "/", "FALSE", LATER, "flag", "1"),
        line("#HttpOnly_.vimeo.com", "FALSE", "/", "FALSE", LATER, "dot", "1"),
        line("vimeo.com", "FALSE", "/", "FALSE", LATER, "host", "1"),
      ),
      NOW,
    );
    // Either one says that the cookie goes to the subdomains as well.
    expect(site?.text.split("\n").slice(1, 4)).toEqual([
      line(".vimeo.com", "TRUE", "/", "FALSE", LATER, "flag", "1"),
      line("#HttpOnly_.vimeo.com", "TRUE", "/", "FALSE", LATER, "dot", "1"),
      line("vimeo.com", "FALSE", "/", "FALSE", LATER, "host", "1"),
    ]);
  });

  it("skips lines that are no cookie, and any with a control character", () => {
    const sites = readCookiesFile(
      file(
        "# a comment",
        "not a cookie",
        line(".vimeo.com", "TRUE", "/", "FALSE", LATER, "short"),
        line(".vimeo.com", "TRUE", "/", "FALSE", "soon", "when", "1"),
        line("bad host!", "TRUE", "/", "FALSE", LATER, "a", "1"),
        line(".vimeo.com", "TRUE", "/", "FALSE", LATER, "bell", "a\u0007b"),
        line(".vimeo.com", "maybe", "/", "FALSE", LATER, "flag", "1"),
        line(".vimeo.com", "TRUE", "/", "FALSE", LATER, "good", "1"),
      ),
      NOW,
    );
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({ site: "vimeo.com", count: 1 });
  });

  it("finds nothing in a file of another kind", () => {
    expect(readCookiesFile("", NOW)).toEqual([]);
    expect(readCookiesFile('[{"domain":".youtube.com","name":"SID"}]', NOW)).toEqual([]);
  });
});
