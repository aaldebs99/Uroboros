import { describe, expect, it } from "vitest";

import { LOGIN_SITES, LoginSite, SiteLoginBody } from "./index.ts";

describe("site logins", () => {
  it("lists the sites yt-dlp signs in to, sorted, without YouTube or Twitch", () => {
    expect(LOGIN_SITES).toContain("vimeo");
    expect(LOGIN_SITES).not.toContain("youtube");
    // Twitch's password sign-in is gone: yt-dlp's Twitch extractor takes its auth-token cookie.
    expect(LOGIN_SITES).not.toContain("twitch");
    expect(LoginSite.safeParse("twitch").success).toBe(false);
    expect([...LOGIN_SITES]).toEqual([...LOGIN_SITES].sort());
    expect(LoginSite.safeParse("not-a-site").success).toBe(false);
  });

  it("takes any printable username and password, but no control characters or empties", () => {
    expect(SiteLoginBody.safeParse({ username: "me@x.org", password: 'a "b" #c\\' }).success).toBe(
      true,
    );
    for (const body of [
      { username: "", password: "x" },
      { username: "me", password: "" },
      { username: "me", password: "line\nbreak" },
      { username: "tab\there", password: "x" },
    ]) {
      expect(SiteLoginBody.safeParse(body).success).toBe(false);
    }
  });
});
