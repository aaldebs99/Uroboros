import type { EntryVersion } from "@uroboros/contract";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { fakeApi } from "@/test/fakeApi";
import { ITEM_ID as ID, itemFixture as item } from "@/test/libraryItem";
import { renderInRouter } from "@/test/render";

import { ItemPage } from "./ItemPage";
import { fetchedWhen } from "./VersionTitle";

/** An entry's versions on the watch page (docs/library.md "Versions"). */

vi.mock("./playable", () => ({
  canPlayOriginal: () => true,
  hasNativeHls: () => false,
  capabilities: () => ({ copyVideo: true, copyAudio: true }),
}));
vi.mock("./Player", () => import("@/test/fakePlayer"));

beforeAll(async () => {
  await import("./Player");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const vid = (n: number) => `0190a3f2-7c1e-7000-8000-${String(n).padStart(12, "0")}`;
const newest: EntryVersion = {
  id: vid(501),
  title: "Big Buck Bunny (4K)",
  fetchedAt: "2026-12-30T14:05:00.000Z",
  width: 3840,
  height: 2160,
  sizeBytes: 9_000_000,
  current: true,
};
const first: EntryVersion = {
  id: vid(500),
  title: "Big Buck Bunny",
  fetchedAt: "2026-12-29T09:30:00.000Z",
  width: 640,
  height: 360,
  sizeBytes: 1_000_000,
  current: false,
};
const versioned = { ...item, versions: [newest, first] };

describe("an entry's versions", () => {
  it("lists them under the title, newest first, each with when it was fetched", async () => {
    fakeApi({ [`GET /api/library/${ID}`]: () => Response.json(versioned) });
    await renderInRouter(<ItemPage entryId={ID} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Big Buck Bunny: 2 versions" }),
    );
    const menu = await screen.findByRole("menu");
    const options = within(menu).getAllByRole("menuitemradio");
    expect(options.map((o) => o.textContent)).toEqual([
      `Big Buck Bunny (4K)${fetchedWhen(newest.fetchedAt)} · 2160p`,
      `Big Buck Bunny${fetchedWhen(first.fetchedAt)} · 360p`,
    ]);
    expect(options[0]).toHaveAttribute("aria-checked", "true");
  });

  it("plays the one picked", async () => {
    const calls = fakeApi({
      [`GET /api/library/${ID}`]: () => Response.json(versioned),
      [`PUT /api/library/${ID}/version`]: () => new Response(null, { status: 204 }),
    });
    await renderInRouter(<ItemPage entryId={ID} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Big Buck Bunny: 2 versions" }),
    );
    await userEvent.click(
      within(await screen.findByRole("menu")).getByRole("menuitemradio", {
        name: new RegExp(`^Big Buck Bunny${fetchedWhen(first.fetchedAt)}`),
      }),
    );
    await waitFor(() => {
      expect(calls.find((c) => c.method === "PUT")).toEqual({
        method: "PUT",
        path: `/api/library/${ID}/version`,
        body: { versionId: first.id },
      });
    });
  });

  it("plays the one picked from where the viewer is, in a session of its own", async () => {
    const SID = vid(600);
    const url = `/api/library/${ID}/playback/sessions/${SID}`;
    const session = {
      id: SID,
      state: "running",
      mode: "encode",
      quality: "720",
      encoder: "libx264",
      width: 1280,
      height: 720,
      bitrate: null,
      reason: "picked",
      url,
      masterUrl: `${url}/master.m3u8`,
      error: null,
    };
    let picked = false;
    const calls = fakeApi({
      // The version playing is its file's: the stream URL says which.
      [`GET /api/library/${ID}`]: () =>
        Response.json({
          ...versioned,
          qualities: ["1080", "720"],
          streamUrl: `${item.streamUrl}?v=${picked ? "first" : "newest"}`,
          versions: [
            { ...newest, current: !picked },
            { ...first, current: picked },
          ],
        }),
      [`PUT /api/library/${ID}/version`]: () => {
        picked = true;
        return new Response(null, { status: 204 });
      },
      "GET /api/exports": () => Response.json([]),
      [`POST /api/library/${ID}/playback`]: () => Response.json(session, { status: 201 }),
      [`GET ${url}`]: () => Response.json(session),
      [`DELETE ${url}`]: () => new Response(null, { status: 204 }),
    });
    const sessions = () =>
      calls.filter((c) => c.method === "POST" && c.path === `/api/library/${ID}/playback`);
    await renderInRouter(<ItemPage entryId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "play to 0:30" }));
    await userEvent.click(screen.getByRole("button", { name: "quality 720p" }));
    await waitFor(() => {
      expect(sessions()).toHaveLength(1);
    });
    await userEvent.click(screen.getByRole("button", { name: "Big Buck Bunny: 2 versions" }));
    await userEvent.click(
      within(await screen.findByRole("menu")).getByRole("menuitemradio", {
        name: new RegExp(`^Big Buck Bunny${fetchedWhen(first.fetchedAt)}`),
      }),
    );
    await waitFor(() => {
      expect(sessions()).toHaveLength(2);
    });
    expect(sessions()[1]?.body).toMatchObject({ quality: "720", start: 30 });
  });

  it("keeps a paused video paused as another version comes in", async () => {
    let picked = false;
    fakeApi({
      [`GET /api/library/${ID}`]: () =>
        Response.json({
          ...versioned,
          streamUrl: `${item.streamUrl}?v=${picked ? "first" : "newest"}`,
          versions: [
            { ...newest, current: !picked },
            { ...first, current: picked },
          ],
        }),
      [`PUT /api/library/${ID}/version`]: () => {
        picked = true;
        return new Response(null, { status: 204 });
      },
      "GET /api/exports": () => Response.json([]),
    });
    await renderInRouter(<ItemPage entryId={ID} />);
    const player = await screen.findByTestId("player");
    expect(player).toHaveAttribute("data-autoplay", "true");
    await userEvent.click(screen.getByRole("button", { name: "play to 0:30" }));
    await userEvent.click(screen.getByRole("button", { name: "pause" }));
    await userEvent.click(screen.getByRole("button", { name: "Big Buck Bunny: 2 versions" }));
    await userEvent.click(
      within(await screen.findByRole("menu")).getByRole("menuitemradio", {
        name: new RegExp(`^Big Buck Bunny${fetchedWhen(first.fetchedAt)}`),
      }),
    );
    await waitFor(() => {
      expect(screen.getByTestId("player")).toHaveAttribute("data-src", `${item.streamUrl}?v=first`);
    });
    expect(screen.getByTestId("player")).toHaveAttribute("data-start", "30");
    expect(screen.getByTestId("player")).toHaveAttribute("data-autoplay", "false");
  });

  /** The item, playing `first` once it is picked; `over` is the first version's item. */
  function switching(over: Record<string, unknown> = {}) {
    let picked = false;
    const SID = vid(601);
    const url = `/api/library/${ID}/playback/sessions/${SID}`;
    const session = {
      id: SID,
      state: "running",
      mode: "encode",
      quality: "original",
      encoder: "libx264",
      width: 640,
      height: 360,
      bitrate: null,
      reason: "video_unsupported",
      url,
      masterUrl: `${url}/master.m3u8`,
      error: null,
    };
    const calls = fakeApi({
      [`GET /api/library/${ID}`]: () =>
        Response.json({
          ...versioned,
          qualities: ["1080", "720"],
          ...(picked ? over : {}),
          streamUrl: `${item.streamUrl}?v=${picked ? "first" : "newest"}`,
          versions: [
            { ...newest, current: !picked },
            { ...first, current: picked },
          ],
        }),
      [`PUT /api/library/${ID}/version`]: () => {
        picked = true;
        return new Response(null, { status: 204 });
      },
      "GET /api/exports": () => Response.json([]),
      [`POST /api/library/${ID}/playback`]: () => Response.json(session, { status: 201 }),
      [`GET ${url}`]: () => Response.json(session),
      [`DELETE ${url}`]: () => new Response(null, { status: 204 }),
    });
    const sessions = () =>
      calls.filter((c) => c.method === "POST" && c.path === `/api/library/${ID}/playback`);
    const pick = async () => {
      await userEvent.click(screen.getByRole("button", { name: "Big Buck Bunny: 2 versions" }));
      await userEvent.click(
        within(await screen.findByRole("menu")).getByRole("menuitemradio", {
          name: new RegExp(`^Big Buck Bunny${fetchedWhen(first.fetchedAt)}`),
        }),
      );
      await waitFor(() => {
        expect(screen.getByTestId("player")).toHaveAttribute(
          "data-src",
          `${item.streamUrl}?v=first`,
        );
      });
    };
    return { sessions, pick };
  }

  it("plays a version without the quality picked as it is", async () => {
    const { sessions, pick } = switching({ qualities: [] });
    await renderInRouter(<ItemPage entryId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "play to 0:30" }));
    await userEvent.click(screen.getByRole("button", { name: "quality 720p" }));
    await waitFor(() => {
      expect(sessions()).toHaveLength(1);
    });
    await pick();
    expect(sessions()).toHaveLength(1);
  });

  it("keeps the viewer's place and pause when a new version fails to play here", async () => {
    const { sessions, pick } = switching();
    await renderInRouter(<ItemPage entryId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "play to 0:30" }));
    await userEvent.click(screen.getByRole("button", { name: "pause" }));
    await pick();
    await userEvent.click(screen.getByRole("button", { name: "load a new source" }));
    await userEvent.click(screen.getByRole("button", { name: "fail to play" }));
    await waitFor(() => {
      expect(sessions()).toHaveLength(1);
    });
    expect(sessions()[0]?.body).toMatchObject({ quality: "original", start: 30 });
    expect(screen.getByTestId("player")).toHaveAttribute("data-autoplay", "false");
  });

  it("shows a plain title with one version", async () => {
    fakeApi({ [`GET /api/library/${ID}`]: () => Response.json({ ...item, versions: [newest] }) });
    await renderInRouter(<ItemPage entryId={ID} />);
    expect(await screen.findByRole("heading", { name: "Big Buck Bunny" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /versions$/ })).not.toBeInTheDocument();
  });

  it("deletes the version playing from the ⋮ menu, after asking", async () => {
    const calls = fakeApi({
      [`GET /api/library/${ID}`]: () => Response.json(versioned),
      [`DELETE /api/library/${ID}/versions/${newest.id}`]: () =>
        new Response(null, { status: 204 }),
    });
    await renderInRouter(<ItemPage entryId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "More actions" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete this version" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete this version?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === "DELETE")).toBe(true);
    });
  });

  it("offers no Delete this version with only one", async () => {
    fakeApi({ [`GET /api/library/${ID}`]: () => Response.json({ ...item, versions: [newest] }) });
    await renderInRouter(<ItemPage entryId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "More actions" }));
    expect(screen.queryByRole("button", { name: "Delete this version" })).not.toBeInTheDocument();
  });
});
