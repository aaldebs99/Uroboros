import { describe, expect, it } from "vitest";

import {
  CookieSite,
  cookiesMayHelp,
  DOWNLOAD_ERROR_KINDS,
  SITE_COOKIES_MAX_CHARS,
  SiteCookiesBody,
} from "./index.ts";

describe("site cookies", () => {
  it("names a site by its domain", () => {
    for (const site of ["youtube.com", "bbc.co.uk", "localhost", "192.168.1.20"]) {
      expect(CookieSite.safeParse(site).success).toBe(true);
    }
    for (const site of ["", ".youtube.com", "YouTube.com", "youtube.com/", "a b"])
      expect(CookieSite.safeParse(site).success).toBe(false);
  });

  it("takes a site's cookies up to a size the api's body limit lets through", () => {
    expect(SiteCookiesBody.safeParse({ cookies: "x" }).success).toBe(true);
    expect(SiteCookiesBody.safeParse({ cookies: "" }).success).toBe(false);
    const long = "x".repeat(SITE_COOKIES_MAX_CHARS + 1);
    expect(SiteCookiesBody.safeParse({ cookies: long }).success).toBe(false);
  });

  it("may help only where being signed in could change the answer", () => {
    expect(DOWNLOAD_ERROR_KINDS.filter(cookiesMayHelp)).toEqual([
      "unavailable",
      "private",
      "age_restricted",
      "login_required",
      "login_failed",
      "rate_limited",
      // A 403 from the site is filed as this too.
      "network",
      "unknown",
    ]);
  });
});
