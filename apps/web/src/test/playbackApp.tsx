import {
  DEFAULT_SPONSORBLOCK,
  DEFAULT_SPONSORBLOCK_COLORS,
  DEFAULT_TWITCH_ADS,
  type NowPlaying,
} from "@uroboros/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import { vi } from "vitest";

import { createAppRouter } from "../router";
import { fakeApi, type Handler } from "./fakeApi";
import { entryFixture } from "./libraryEntry";
import { ITEM_ID, itemFixture } from "./libraryItem";
import { pauses, plays } from "./videoPlayer";

/**
 * The whole app for the mini player's tests (docs/library.md "Mini player"). A test file mocks
 * `@/library/playable` and `@/library/Player` (`test/videoPlayer.tsx`) itself.
 */

export const OTHER_ID = "0190a3f2-7c1e-7000-8000-0000000000c9";
export const LIST_ID = "0190a3f2-7c1e-7000-8000-0000000000b1";
export const CLAIM = "0190a3f2-7c1e-7000-8000-0000000000a1";

export const elsewhere = (over: Partial<NowPlaying> = {}): NowPlaying => ({
  id: "0190a3f2-7c1e-7000-8000-0000000000a9",
  deviceId: "another-device",
  source: { kind: "item", entryId: ITEM_ID },
  title: "Big Buck Bunny",
  thumbnailUrl: null,
  position: 120,
  duration: 596,
  ...over,
});

export const preferences = (miniPlayer: boolean) => () =>
  Response.json({
    sponsorBlock: DEFAULT_SPONSORBLOCK,
    sponsorBlockColors: DEFAULT_SPONSORBLOCK_COLORS,
    twitchAds: DEFAULT_TWITCH_ADS,
    miniPlayer,
  });

const item = (id: string, title: string) => ({ ...itemFixture, id, title });

/** The app at `path`, a signed-in person's, on a fake api that `routes` adds to. */
export async function openAt(path: string, routes: Record<string, Handler> = {}) {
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
    "GET /api/me/preferences": preferences(true),
    "GET /api/me/playing": () => Response.json({ playing: null }),
    "POST /api/me/playing": () => Response.json({ id: CLAIM }),
    [`PUT /api/me/playing/${CLAIM}`]: () => new Response(null, { status: 204 }),
    [`DELETE /api/me/playing/${CLAIM}`]: () => new Response(null, { status: 204 }),
    [`GET /api/library/${ITEM_ID}`]: () => Response.json(item(ITEM_ID, "Big Buck Bunny")),
    [`GET /api/library/${OTHER_ID}`]: () => Response.json(item(OTHER_ID, "Sintel")),
    ...routes,
  });
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("button", { name: "Open navigation" });
  const go = (to: string) => act(() => router.navigate({ to }));
  return { calls, router, client, go, view };
}

export const video = () => screen.findByTestId<HTMLVideoElement>("video");
export const mini = () => screen.queryByRole("region", { name: "Mini player" });
export const miniPlayer = () => screen.findByRole("region", { name: "Mini player" });
export const plain = (calls: { method: string; path: string }[]) =>
  calls.map((c) => `${c.method} ${c.path}`);

/** jsdom's media elements say they play and pause, for `beforeEach`. */
export function mediaPlays(): void {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    plays(this as HTMLVideoElement);
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    pauses(this as HTMLVideoElement);
  });
}

/** Playlist `LIST_ID` with these videos on its first page. */
export const playlist = (
  entries: string[],
  more: { cursor: string; next: () => Response | Promise<Response> } | null = null,
): Record<string, Handler> => ({
  [`GET /api/playlists/${LIST_ID}`]: () =>
    Response.json({
      id: LIST_ID,
      kind: "manual",
      name: "Road trip",
      count: 2,
      coverThumbnailUrl: null,
      url: null,
      updatedAt: "2026-11-24T00:00:00.000Z",
      hideFromLibrary: false,
      description: null,
    }),
  "GET /api/library": (_init, url) =>
    more !== null && url.searchParams.get("cursor") === more.cursor
      ? more.next()
      : libraryPage(entries, more?.cursor ?? null),
});

export const libraryPage = (entries: string[], nextCursor: string | null = null) =>
  Response.json({ entries: entries.map((id) => entryFixture({ id })), nextCursor });

/** Another device's playback on offer. */
export const playingElsewhere = (playing: NowPlaying): Record<string, Handler> => ({
  "GET /api/me/playing": () => Response.json({ playing }),
  [`DELETE /api/me/playing/${playing.id}`]: () => new Response(null, { status: 204 }),
});
