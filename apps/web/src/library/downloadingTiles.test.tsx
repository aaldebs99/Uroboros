import type { Download } from "@uroboros/contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { followLiveEvents, type LiveMessage } from "@/api/liveEvents";
import { LiveEventsProvider } from "@/downloads/LiveEvents";
import { downloadFixture } from "@/test/activity";
import { fakeApi } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";

import { LibraryPage, type LibraryViewFilters } from "./LibraryPage";

/** Videos still downloading, first in the Library (docs/library.md#videos-and-audio). */

vi.mock("@/api/liveEvents", () => ({ followLiveEvents: vi.fn() }));

const entry = {
  id: "0190a3f2-7c1e-7000-8000-0000000000b1",
  mediaId: "0190a3f2-7c1e-7000-8000-0000000000b2",
  title: "Sintel",
  channel: "Blender",
  uploadDate: null,
  duration: 888,
  thumbnailUrl: null,
  previewUrl: null,
  hasVideo: false,
  profileName: "Best",
  origin: "download",
  sizeBytes: 1024,
  container: "mp4",
  addedAt: "2026-11-22T10:00:00.000Z",
  progress: null,
  tags: [],
  kept: false,
  subscription: null,
  channelKey: null,
};
const VIDEO = {
  channel: "Blender",
  duration: 596,
  thumbnailUrl: "/api/downloads/x/thumbnail?v=1",
};
const running = (over: Partial<Download> = {}) => downloadFixture({ video: VIDEO, ...over });
const other = (n: number, over: Partial<Download>) =>
  running({ id: `0190a3f2-7c1e-7000-8000-00000000001${String(n)}`, ...over });

afterEach(() => {
  vi.mocked(followLiveEvents).mockReset();
});

/** The Library over a person's active downloads; returns what delivers their live events. */
async function library(
  active: Download[],
  o: {
    kind?: "video" | "audio";
    filters?: LibraryViewFilters;
    entries?: () => unknown[] | Promise<unknown[]>;
  } = {},
) {
  let deliver: (m: LiveMessage) => void = () => undefined;
  vi.mocked(followLiveEvents).mockImplementation((onMessage) => {
    deliver = onMessage;
    return () => undefined;
  });
  fakeApi({
    "GET /api/downloads": () => Response.json(active),
    "GET /api/library": async () =>
      Response.json({ entries: await (o.entries?.() ?? [entry]), nextCursor: null }),
  });
  await renderInRouter(
    <LiveEventsProvider>
      <LibraryPage kind={o.kind ?? "video"} filters={o.filters ?? {}} />
    </LiveEventsProvider>,
  );
  return (event: Extract<LiveMessage, { kind: "event" }>["event"]) => {
    act(() => {
      deliver({ kind: "event", event });
    });
  };
}

const tile = () => screen.findByRole("listitem", { name: "Downloading: Big Buck Bunny" });
const tiles = () => screen.queryAllByRole("listitem", { name: /^Downloading: / });
/** The library's own tiles are in, so a missing placeholder is one that isn't shown. */
const loaded = async () => {
  await screen.findByRole("link", { name: "Sintel" });
  await new Promise((done) => setTimeout(done, 20));
};

describe("videos still downloading, in the Library", () => {
  it("come first with their picture, channel, length and progress, and open Downloads", async () => {
    const deliver = await library([running()]);
    const li = await tile();
    await screen.findByRole("link", { name: "Sintel" });
    expect(li.parentElement?.firstElementChild).toBe(li);
    expect(li.querySelector("img")).toHaveAttribute("src", VIDEO.thumbnailUrl);
    expect(li.querySelector(".animate-spin")).not.toBeNull();
    expect(within(li).getByText("Blender")).toBeInTheDocument();
    expect(within(li).getByText("9:56")).toBeInTheDocument();
    expect(within(li).getByText("Starting")).toBeInTheDocument();
    expect(within(li).getByRole("link", { name: "Big Buck Bunny" })).toHaveAttribute(
      "href",
      "/downloads",
    );
    deliver({
      type: "progress",
      fetchKey: running().fetchKey,
      progress: {
        phase: "downloading",
        percent: 41.6,
        downloadedBytes: 1,
        totalBytes: 2,
        speed: 1024 * 1024,
        eta: 38,
      },
    });
    expect(within(li).getByText("Downloading 42% · 1.0 MB/s · 0:38 left")).toBeInTheDocument();
  });

  it("show a plain tile until their details are known", async () => {
    const deliver = await library([running({ video: null })]);
    const li = await tile();
    expect(li.querySelector("img")).toBeNull();
    expect(li.querySelector(".animate-spin")).not.toBeNull();
    deliver({ type: "state", download: running() });
    expect((await tile()).querySelector("img")).toHaveAttribute("src", VIDEO.thumbnailUrl);
  });

  it("leave out what only waits in the queue", async () => {
    await library([running({ state: "queued" })]);
    await loaded();
    expect(tiles()).toHaveLength(0);
  });

  it("are split between Videos and Audio by what they will be", async () => {
    await library([running(), other(1, { title: "A song", audioOnly: true })], { kind: "audio" });
    expect(await screen.findByText("A song")).toBeInTheDocument();
    expect(tiles()).toHaveLength(1);
  });

  it.each([{ q: "bunny" }, { tag: "music" }, { watched: false }])(
    "stay out of a narrowed library (%o)",
    async (filters) => {
      await library([running()], { filters });
      await loaded();
      expect(tiles()).toHaveLength(0);
    },
  );

  it("stay out while their channel is hidden from the library, unless Show hidden is on", async () => {
    await library([running({ hidden: true })]);
    await loaded();
    expect(tiles()).toHaveLength(0);
    document.body.innerHTML = "";
    await library([running({ hidden: true })], { filters: { showHidden: true } });
    expect(await tile()).toBeInTheDocument();
  });

  it.each([
    { kind: "video", audioOnly: false, message: "Nothing here yet." },
    { kind: "audio", audioOnly: true, message: "No audio yet." },
  ] as const)(
    "take the place of an empty library's message, until they fail ($kind)",
    async ({ kind, audioOnly, message }) => {
      const deliver = await library([running({ audioOnly })], { kind, entries: () => [] });
      expect(await tile()).toBeInTheDocument();
      expect(screen.queryByText(message)).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Go to Downloads" })).not.toBeInTheDocument();
      deliver({ type: "state", download: running({ audioOnly, state: "failed" }) });
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(tiles()).toHaveLength(0);
    },
  );

  it.each([
    { what: "only waits in the queue", over: { state: "queued" } },
    { what: "shows on Audio", over: { audioOnly: true } },
  ] as const)("leave an empty library its message when the download $what", async ({ over }) => {
    await library([running(over)], { entries: () => [] });
    expect(await screen.findByText("Nothing here yet.")).toBeInTheDocument();
    // Long enough for the downloads to have come in too.
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.getByText("Nothing here yet.")).toBeInTheDocument();
    expect(tiles()).toHaveLength(0);
  });

  it("stay until the finished video's own tile is there", async () => {
    let answer: (entries: unknown[]) => void = () => undefined;
    let first = true;
    const deliver = await library([running()], {
      entries: () => {
        if (first) {
          first = false;
          return [entry];
        }
        return new Promise((resolve) => {
          answer = resolve;
        });
      },
    });
    await tile();
    await loaded();
    deliver({ type: "state", download: running({ state: "done" }) });
    await new Promise((done) => setTimeout(done, 20));
    expect(tiles()).toHaveLength(1);
    answer([{ ...entry, id: "0190a3f2-7c1e-7000-8000-0000000000b9", title: "Big Buck Bunny" }]);
    await waitFor(() => {
      expect(tiles()).toHaveLength(0);
    });
    expect(screen.getByRole("link", { name: "Big Buck Bunny" })).toHaveAttribute(
      "href",
      "/library/0190a3f2-7c1e-7000-8000-0000000000b9",
    );
  });

  it.each(["failed", "cancelled"] as const)("go once %s", async (state) => {
    const deliver = await library([running()]);
    await tile();
    deliver({ type: "state", download: running({ state }) });
    await waitFor(() => {
      expect(tiles()).toHaveLength(0);
    });
  });
});
