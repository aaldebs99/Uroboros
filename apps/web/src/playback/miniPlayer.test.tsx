import {
  DEFAULT_SPONSORBLOCK,
  DEFAULT_SPONSORBLOCK_COLORS,
  DEFAULT_TWITCH_ADS,
  type NowPlaying,
} from "@uroboros/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { playingKey } from "@/api/nowPlaying";

import { createAppRouter } from "../router";
import { fakeApi, type Handler } from "../test/fakeApi";
import { entryFixture } from "../test/libraryEntry";
import { ITEM_ID, itemFixture } from "../test/libraryItem";
import { streamView } from "../test/streams";
import { ends, pauses, plays, reaches } from "../test/videoPlayer";
import { deviceId, leavePlaying } from "./device";

/** The mini player (docs/library.md "Mini player"): the app's one player as pages come and go. */

vi.mock("@/library/playable", () => ({
  canPlayOriginal: () => true,
  hasNativeHls: () => false,
  capabilities: () => ({ copyVideo: true, copyAudio: true }),
}));
vi.mock("@/library/Player", () => import("../test/videoPlayer"));

const OTHER_ID = "0190a3f2-7c1e-7000-8000-0000000000c9";
const LIST_ID = "0190a3f2-7c1e-7000-8000-0000000000b1";
const CLAIM = "0190a3f2-7c1e-7000-8000-0000000000a1";

const elsewhere = (over: Partial<NowPlaying> = {}): NowPlaying => ({
  id: "0190a3f2-7c1e-7000-8000-0000000000a9",
  deviceId: "another-device",
  source: { kind: "item", entryId: ITEM_ID },
  title: "Big Buck Bunny",
  thumbnailUrl: null,
  position: 120,
  duration: 596,
  ...over,
});

const preferences = (miniPlayer: boolean) => () =>
  Response.json({
    sponsorBlock: DEFAULT_SPONSORBLOCK,
    sponsorBlockColors: DEFAULT_SPONSORBLOCK_COLORS,
    twitchAds: DEFAULT_TWITCH_ADS,
    miniPlayer,
  });

const item = (id: string, title: string) => ({ ...itemFixture, id, title });

async function openAt(path: string, routes: Record<string, Handler> = {}) {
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

const video = () => screen.findByTestId<HTMLVideoElement>("video");
const mini = () => screen.queryByRole("region", { name: "Mini player" });
const miniPlayer = () => screen.findByRole("region", { name: "Mini player" });
const plain = (calls: { method: string; path: string }[]) =>
  calls.map((c) => `${c.method} ${c.path}`);

beforeEach(() => {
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
});

afterEach(() => {
  localStorage.clear();
});

describe("on the device that plays", () => {
  it("goes on in the mini player as its page goes, and back on its page, in the same element", async () => {
    const { go, router } = await openAt(`/library/${ITEM_ID}`);
    const el = await video();
    act(() => {
      plays(el);
    });
    expect(mini()).toBeNull();

    await go("/downloads");
    const card = await miniPlayer();
    expect(within(card).getByTestId("video")).toBe(el);
    expect(el.paused).toBe(false);

    await userEvent.click(within(card).getByRole("link", { name: "Expand" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/library/${ITEM_ID}`);
      expect(mini()).toBeNull();
    });
    expect(await video()).toBe(el);
    expect(el.isConnected).toBe(true);
  });

  it("closes a paused player with its page, leaving its place for other devices", async () => {
    const { go, calls } = await openAt(`/library/${ITEM_ID}`);
    const el = await video();
    act(() => {
      plays(el);
      reaches(el, 60);
      pauses(el);
    });
    await go("/downloads");
    expect(screen.queryByTestId("video")).toBeNull();
    expect(mini()).toBeNull();
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PUT",
        path: `/api/me/playing/${CLAIM}`,
        body: { position: 60, duration: 596, paused: true },
      });
    });
    expect(plain(calls)).not.toContain(`DELETE /api/me/playing/${CLAIM}`);
  });

  it("pauses, plays and closes from the mini player, clearing it everywhere", async () => {
    const { go, calls } = await openAt(`/library/${ITEM_ID}`);
    const el = await video();
    act(() => {
      plays(el);
    });
    await go("/downloads");
    const card = await miniPlayer();
    await userEvent.click(within(card).getByRole("button", { name: "Pause" }));
    expect(el.paused).toBe(true);
    await userEvent.click(within(card).getByRole("button", { name: "Play" }));
    expect(el.paused).toBe(false);
    await userEvent.click(within(card).getByRole("button", { name: "Close mini player" }));
    expect(mini()).toBeNull();
    expect(screen.queryByTestId("video")).toBeNull();
    await waitFor(() => {
      expect(plain(calls)).toContain(`DELETE /api/me/playing/${CLAIM}`);
    });
  });

  it("gives way to another watch page's player", async () => {
    const { go } = await openAt(`/library/${ITEM_ID}`);
    const first = await video();
    act(() => {
      plays(first);
    });
    await go("/downloads");
    await miniPlayer();
    await go(`/library/${OTHER_ID}`);
    await waitFor(() => {
      expect(screen.getByTestId("video")).toHaveAttribute("title", "Sintel");
    });
    expect(first.isConnected).toBe(false);
    expect(mini()).toBeNull();
  });

  it("goes as the video ends", async () => {
    const { go, calls } = await openAt(`/library/${ITEM_ID}`);
    const el = await video();
    act(() => {
      plays(el);
    });
    await go("/downloads");
    await miniPlayer();
    act(() => {
      ends(el);
    });
    await waitFor(() => {
      expect(mini()).toBeNull();
    });
    await waitFor(() => {
      expect(plain(calls)).toContain(`DELETE /api/me/playing/${CLAIM}`);
    });
  });

  it("ends playback with its page while the setting is off, and tells no device", async () => {
    const { go, calls } = await openAt(`/library/${ITEM_ID}`, {
      "GET /api/me/preferences": preferences(false),
    });
    const el = await video();
    await waitFor(() => {
      expect(plain(calls)).toContain("GET /api/me/preferences");
    });
    await act(() => Promise.resolve());
    act(() => {
      plays(el);
    });
    await go("/downloads");
    expect(screen.queryByTestId("video")).toBeNull();
    expect(mini()).toBeNull();
    expect(plain(calls)).not.toContain("POST /api/me/playing");
  });
});

describe("on the person's other devices", () => {
  const playingElsewhere = (playing: NowPlaying): Record<string, Handler> => ({
    "GET /api/me/playing": () => Response.json({ playing }),
    [`DELETE /api/me/playing/${playing.id}`]: () => new Response(null, { status: 204 }),
  });

  it("offers it paused, loading nothing, and plays it from its place when pressed", async () => {
    const { calls } = await openAt("/downloads", playingElsewhere(elsewhere()));
    const card = await miniPlayer();
    expect(within(card).getByText("Big Buck Bunny")).toBeInTheDocument();
    expect(screen.queryByTestId("video")).toBeNull();
    expect(plain(calls)).not.toContain(`GET /api/library/${ITEM_ID}`);

    await userEvent.click(within(card).getByRole("button", { name: "Resume Big Buck Bunny" }));
    const el = await video();
    expect(card).toContainElement(el);
    expect(el).toHaveAttribute("data-start", "120");
  });

  it("goes on with it on its page from Expand, in the one player", async () => {
    const { router } = await openAt("/downloads", playingElsewhere(elsewhere()));
    await userEvent.click(within(await miniPlayer()).getByRole("button", { name: "Expand" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/library/${ITEM_ID}`);
    });
    const el = await video();
    expect(el).toHaveAttribute("data-start", "120");
    expect(mini()).toBeNull();
  });

  it("comes and goes as the other device plays and closes it", async () => {
    let playing: NowPlaying | null = null;
    const { client } = await openAt("/downloads", {
      "GET /api/me/playing": () => Response.json({ playing }),
    });
    expect(mini()).toBeNull();
    playing = elsewhere();
    await act(() => client.invalidateQueries({ queryKey: playingKey }));
    await miniPlayer();
    playing = null;
    await act(() => client.invalidateQueries({ queryKey: playingKey }));
    await waitFor(() => {
      expect(mini()).toBeNull();
    });
  });

  it("closes it on every device", async () => {
    const playing = elsewhere();
    const { calls } = await openAt("/downloads", playingElsewhere(playing));
    const card = await miniPlayer();
    await userEvent.click(within(card).getByRole("button", { name: "Close mini player" }));
    expect(mini()).toBeNull();
    await waitFor(() => {
      expect(plain(calls)).toContain(`DELETE /api/me/playing/${playing.id}`);
    });
  });

  it("starts a video on demand's link again at its place, and a live one at live", async () => {
    const view = streamView();
    const url = "https://example.com/v";
    const routes = (live: boolean) => ({
      ...playingElsewhere(elsewhere({ source: { kind: "stream", url, live } })),
      "POST /api/streams": () => Response.json(view, { status: 201 }),
      [`GET /api/streams/${view.id}`]: () => Response.json({ ...view, state: "starting" }),
      [`DELETE /api/streams/${view.id}`]: () => new Response(null, { status: 204 }),
    });
    for (const live of [false, true]) {
      const { calls, view: app } = await openAt("/downloads", routes(live));
      const resume = within(await miniPlayer()).getByRole("button", { name: /^Resume/ });
      await userEvent.click(resume);
      await waitFor(() => {
        const start = calls.find((c) => c.method === "POST" && c.path === "/api/streams");
        expect(start?.body).toMatchObject({ url });
        expect((start?.body as { from?: number }).from).toBe(live ? undefined : 120);
      });
      expect(await screen.findByText("Starting the stream…")).toBeInTheDocument();
      app.unmount();
    }
  });

  it("doesn't offer what this browser left paused, nor on a watch page", async () => {
    const playing = elsewhere();
    leavePlaying(playing.id);
    const { calls } = await openAt("/downloads", playingElsewhere(playing));
    await waitFor(() => {
      expect(plain(calls)).toContain("GET /api/me/playing");
    });
    await act(() => Promise.resolve());
    expect(mini()).toBeNull();
  });

  it("offers this browser's own only when it was there as the tab loaded", async () => {
    const own = elsewhere({ deviceId: deviceId() });
    let playing: NowPlaying = own;
    const { client } = await openAt("/downloads", {
      "GET /api/me/playing": () => Response.json({ playing }),
    });
    await miniPlayer();
    // Another tab of it started something.
    playing = { ...own, id: "0190a3f2-7c1e-7000-8000-0000000000aa" };
    await act(() => client.invalidateQueries({ queryKey: playingKey }));
    await waitFor(() => {
      expect(mini()).toBeNull();
    });
  });

  it("doesn't bring back what it offered before this tab played, once that closes", async () => {
    let answers = 0;
    const { go, calls } = await openAt("/downloads", {
      "GET /api/me/playing": () =>
        ++answers === 1
          ? Response.json({ playing: elsewhere() })
          : new Promise<Response>(() => undefined),
    });
    await miniPlayer();
    await go(`/library/${OTHER_ID}`);
    const el = await video();
    act(() => {
      plays(el);
    });
    await go("/downloads");
    const asked = () => plain(calls).filter((c) => c === "GET /api/me/playing").length;
    const before = asked();
    await userEvent.click(
      within(await miniPlayer()).getByRole("button", { name: "Close mini player" }),
    );
    // Not at once, from what it knew: only once the server says it is still there.
    expect(asked()).toBe(before + 1);
    expect(mini()).toBeNull();
  });

  it("asks for nothing while the setting is off", async () => {
    const { calls } = await openAt("/downloads", {
      ...playingElsewhere(elsewhere()),
      "GET /api/me/preferences": preferences(false),
    });
    await waitFor(() => {
      expect(plain(calls)).toContain("GET /api/me/preferences");
    });
    await act(() => Promise.resolve());
    expect(mini()).toBeNull();
  });
});

describe("a playlist", () => {
  it("goes on to its next video in the mini player", async () => {
    const { go, router, calls } = await openAt(`/library/${ITEM_ID}?list=${LIST_ID}`, {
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
      "GET /api/library": () =>
        Response.json({
          entries: [entryFixture({ id: ITEM_ID }), entryFixture({ id: OTHER_ID, title: "Sintel" })],
          nextCursor: null,
        }),
    });
    const el = await video();
    act(() => {
      plays(el);
    });
    await go("/downloads");
    await miniPlayer();
    await waitFor(() => {
      expect(plain(calls)).toContain("GET /api/library");
    });
    await act(() => Promise.resolve());
    act(() => {
      ends(el);
    });
    await waitFor(() => {
      expect(screen.getByTestId("video")).toHaveAttribute("title", "Sintel");
    });
    expect(await miniPlayer()).toContainElement(screen.getByTestId("video"));
    expect(router.state.location.pathname).toBe("/downloads");
  });
});
