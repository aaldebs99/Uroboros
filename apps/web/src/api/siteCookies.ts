import { SiteCookies, SiteCookiesView } from "@uroboros/contract";
import { useQuery } from "@tanstack/react-query";

import { useRefreshing } from "./account";
import { deleteJson, getJson, putJson } from "./client";

export const siteCookiesKey = ["api", "me", "site-cookies"] as const;
const path = (site: string) => `/api/me/site-cookies/${encodeURIComponent(site)}`;

/** The sites the caller saved cookies for, and whether the server can save any. */
export const useSiteCookies = () =>
  useQuery({
    queryKey: siteCookiesKey,
    queryFn: ({ signal }) => getJson("/api/me/site-cookies", SiteCookies, { signal }),
  });

/** Saves (or replaces) the caller's cookies for each of these sites, one after another. */
export const useSaveSiteCookies = () =>
  useRefreshing(siteCookiesKey, async (sites: readonly { site: string; text: string }[]) => {
    for (const { site, text } of sites)
      await putJson(path(site), SiteCookiesView, { cookies: text });
  });

export const useRemoveSiteCookies = () =>
  useRefreshing(siteCookiesKey, (site: string) => deleteJson(path(site)));
