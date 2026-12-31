import type { DownloadRequest, LibraryPageEntry, PreviewEntry } from "@uroboros/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { createAppRouter } from "../router";
import { fakeApi, type Handler } from "./fakeApi";
import { streamView } from "./streams";

/** The Ctrl+K search palette for tests (search/SearchPalette.tsx), on a fake api. */

export const REQUEST = "0190a3f2-7c1e-7000-8000-0000000000b1";
export const VIEW = "0190a3f2-7c1e-7000-8000-0000000000d1";
export const BUNNY = "https://youtu.be/aqz-KE-bpKQ";

/** A library page's entry. */
export const entry = (n: number, title: string): LibraryPageEntry => ({
  id: `0190a3f2-7c1e-7000-8000-${String(n).padStart(12, "0")}`,
  mediaId: `0190a3f2-7c1e-7000-9000-${String(n).padStart(12, "0")}`,
  title,
  channel: "Blender",
  uploadDate: "2008-05-20",
  duration: 596,
  thumbnailUrl: null,
  previewUrl: null,
  hasVideo: false,
  profileName: "Best up to 1080p (MP4)",
  origin: "download",
  sizeBytes: 1024,
  container: "mp4",
  addedAt: "2026-11-22T10:00:00.000Z",
  progress: null,
  tags: [],
  kept: false,
  subscription: null,
  channelKey: null,
  webpageUrl: null,
  sponsorSegmentsRefetchable: false,
  refetchable: false,
  playlistIds: [],
  sponsorLabel: null,
});

export const result = (id: string, title: string): PreviewEntry => ({
  id,
  extractor: "Youtube",
  url: `https://www.youtube.com/watch?v=${id}`,
  title,
  duration: 465,
  uploader: "Blender Studio",
  thumbnailUrl: null,
});

export function request(over: Partial<DownloadRequest>): DownloadRequest {
  return {
    id: REQUEST,
    url: "https://www.youtube.com/results?search_query=spring&sp=EgIQAQ%3D%3D",
    profileId: "0190a3f2-7c1e-7000-8000-0000000000a1",
    state: "probing",
    kind: null,
    title: null,
    groups: [],
    errorKind: null,
    errorMessage: null,
    stderrTail: [],
    retryAt: null,
    selected: null,
    site: null,
    withCookies: false,
    createdAt: "2026-11-23T04:00:00.000Z",
    ...over,
  };
}

export const page = (entries: LibraryPageEntry[]) => Response.json({ entries, nextCursor: null });

/** The library answers words with `byWords` and links with `byLink`; the page's own list is empty. */
export function setup(
  library: { byWords?: LibraryPageEntry[]; byLink?: LibraryPageEntry[] } = {},
  routes: Record<string, Handler> = {},
) {
  const calls = fakeApi({
    "GET /api/info": () =>
      Response.json({ name: "uroboros", version: "0.0.0", publicBaseUrl: null }),
    "GET /api/me": () =>
      Response.json({
        id: "0190a3f2-7c1e-7000-8000-000000000001",
        displayName: "Alice",
        email: null,
        role: "member",
        method: "local",
        isBootstrap: false,
      }),
    "GET /api/me/push": () =>
      Response.json({ enabled: false, publicKey: null, devices: [], maxDevices: 10 }),
    "GET /api/format-profiles": () => Response.json([]),
    "GET /api/library": (_init, url) => {
      if (url.searchParams.has("url")) return page(library.byLink ?? []);
      if (url.searchParams.has("q")) return page(library.byWords ?? []);
      return page([]);
    },
    ...routes,
  });
  const router = createAppRouter(createMemoryHistory({ initialEntries: ["/"] }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { calls, router };
}

export async function openPalette() {
  await screen.findByRole("navigation", { name: "Primary" });
  await userEvent.keyboard("{Control>}k{/Control}");
  return screen.findByRole("combobox", { name: "Search your library or paste a link" });
}

/** A row's text as assistive tech reads it: without what is hidden from it (its key caps). */
export function spoken(row: HTMLElement): string {
  const copy = row.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent;
}

export const options = () =>
  within(screen.getByRole("listbox", { name: "Results" }))
    .queryAllByRole("option")
    .map(spoken);

export const SPRING = result("WhWc3b3KhnY", "Spring");
export const SPRITE = result("_cMxraX_5RE", "Sprite Fright");

/** YouTube's answer to a search for "spring": Spring, then Sprite Fright; each queues. */
export const youtubeRoutes = (): Record<string, Handler> => ({
  "POST /api/downloads/search": () => Response.json(request({}), { status: 202 }),
  [`GET /api/downloads/requests/${REQUEST}`]: () =>
    Response.json(
      request({
        state: "choosing",
        kind: "playlist",
        title: "spring",
        groups: [
          {
            name: "YouTube",
            url: null,
            ticked: false,
            truncated: false,
            entries: [SPRING, SPRITE],
          },
        ],
      }),
    ),
  [`POST /api/downloads/requests/${REQUEST}/queue`]: () => Response.json({ queued: 1, skipped: 0 }),
});

/** A stream that starts as `VIEW`. */
export const streamRoutes = (): Record<string, Handler> => ({
  "POST /api/streams": () => Response.json(streamView({ id: VIEW }), { status: 201 }),
  [`GET /api/streams/${VIEW}`]: () => Response.json(streamView({ id: VIEW })),
});

/** Searches YouTube for "spring" from the palette; the field, once its results are listed. */
export async function youtubeResults() {
  const field = await openPalette();
  await userEvent.type(field, "spring");
  await screen.findByText("Nothing in your library matches “spring”.");
  await userEvent.keyboard("{Enter}");
  await screen.findByRole("group", { name: "On YouTube" });
  return field;
}

/** Ctrl (or ⌘) with `key` on the field; false when the palette kept it from the browser. */
export const mod = (field: HTMLElement, key: string, init: KeyboardEventInit = { ctrlKey: true }) =>
  fireEvent.keyDown(field, { key, ...init });

export const selected = () =>
  screen.getAllByRole("option").findIndex((o) => o.getAttribute("aria-selected") === "true");
