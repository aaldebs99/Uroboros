import {
  CookiesOffer,
  SiteCookies,
  SiteCookiesView,
  type UseCookiesBody,
} from "@uroboros/contract";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { useRefreshing } from "./account";
import { deleteJson, getJson, postNoContent, putJson } from "./client";

export const siteCookiesKey = ["api", "me", "site-cookies"] as const;
const path = (site: string) => `/api/me/site-cookies/${encodeURIComponent(site)}`;

/** The sites the caller saved cookies for, and whether the server can save any. */
export const useSiteCookies = () =>
  useQuery({
    queryKey: siteCookiesKey,
    queryFn: ({ signal }) => getJson("/api/me/site-cookies", SiteCookies, { signal }),
  });

/**
 * Saves (or replaces) the caller's cookies for each of these sites, one after another, saying as each
 * is: those before one that fails stay saved.
 */
export const useSaveSiteCookies = () =>
  useRefreshing(
    siteCookiesKey,
    async ({
      sites,
      onSaved,
    }: {
      sites: readonly { site: string; text: string }[];
      onSaved: (site: string) => void;
    }) => {
      for (const { site, text } of sites) {
        await putJson(path(site), SiteCookiesView, { cookies: text });
        onSaved(site);
      }
    },
  );

export const useRemoveSiteCookies = () =>
  useRefreshing(siteCookiesKey, (site: string) => deleteJson(path(site)));

/** Under the saved cookies' key: saving or removing some changes what they are offered for. */
export const cookieOffersKey = [...siteCookiesKey, "offers"] as const;

/** What a toast asks the caller's cookies for, oldest first; the live events say when it changes. */
export const useCookieOffers = () =>
  useQuery({
    queryKey: cookieOffersKey,
    queryFn: ({ signal }) =>
      getJson("/api/me/site-cookies/offers", z.array(CookiesOffer), { signal }),
  });

/** Tries this one download or link of the caller's again, with their cookies for its site. */
export function useMyCookies() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (what: UseCookiesBody) => postNoContent("/api/me/site-cookies/use", what),
    // Whatever came of it: perhaps another device answered first.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: siteCookiesKey });
      void client.invalidateQueries({ queryKey: ["api", "downloads"] });
    },
  });
}

/** Dismisses the toasts about these: here at once, and on the caller's other devices as they hear. */
export async function dismissCookieOffers(client: QueryClient, ids: readonly string[]) {
  // A list asked for before this would bring them back.
  await client.cancelQueries({ queryKey: cookieOffersKey });
  client.setQueryData<CookiesOffer[]>(cookieOffersKey, (old) =>
    old?.filter((o) => !ids.includes(o.id)),
  );
  try {
    await postNoContent("/api/me/site-cookies/offers/dismiss", { ids });
  } finally {
    void client.invalidateQueries({ queryKey: cookieOffersKey });
  }
}

/** Fetches the offers again when this download is one of them: it moved on. */
export function refreshOffersHolding(client: QueryClient, downloadId: string): void {
  const held = client.getQueryData<CookiesOffer[]>(cookieOffersKey);
  if (held?.some((o) => o.id === downloadId) === true)
    void client.invalidateQueries({ queryKey: cookieOffersKey });
}
