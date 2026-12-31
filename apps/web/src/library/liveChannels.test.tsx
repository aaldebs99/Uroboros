import type { StreamChannel } from "@uroboros/contract";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import { fakeApi } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";
import { streamChannel } from "@/test/streams";

import { LibraryPage } from "./LibraryPage";

/** Saved stream channels live now, first on Library › Videos (docs/library.md#videos-and-audio). */

const entry = {
  id: "0190a3f2-7c1e-7000-8000-0000000000b1",
  mediaId: "0190a3f2-7c1e-7000-8000-0000000000b2",
  title: "Big Buck Bunny",
  channel: "Blender",
  uploadDate: "2008-05-20",
  duration: 596,
  thumbnailUrl: null,
  previewUrl: null,
  hasVideo: false,
  profileName: "Best up to 1080p (MP4)",
  origin: "download",
  sizeBytes: 5 * 1024 * 1024,
  container: "mp4",
  addedAt: "2026-11-22T10:00:00.000Z",
  progress: null,
  tags: [],
  kept: false,
  subscription: null,
  channelKey: null,
};

afterEach(() => {
  vi.restoreAllMocks();
  toast.dismiss();
});

const ON_AIR = "0190a3f2-7c1e-7000-8000-0000000000e2";
const onAir = streamChannel({
  id: ON_AIR,
  name: "On air",
  live: {
    ...streamChannel().live,
    state: "live",
    title: "Playing now",
    since: new Date(Date.now() - 3_600_000).toISOString(),
  },
});

/** A library of `entries`, and the person's saved channels. */
function serveLive(channels: StreamChannel[], entries: unknown[] = [entry]) {
  return fakeApi({
    "GET /api/library": () => Response.json({ entries, nextCursor: null }),
    "GET /api/stream-channels": () => Response.json(channels),
    [`PATCH /api/stream-channels/${ON_AIR}`]: () =>
      Response.json({ ...onAir, showInLibrary: false }),
    "POST /api/downloads": () => Response.json(probing(onAir.liveUrl), { status: 202 }),
  });
}

/** The download request a pasted link makes, still being looked at. */
const probing = (url: string) => ({
  id: "0190a3f2-7c1e-7000-8000-0000000000f1",
  url,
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
  createdAt: "2026-12-12T18:00:00.000Z",
});

describe("saved channels live now, in the Library", () => {
  it("come first, before the videos, and watch the stream", async () => {
    const calls = serveLive([
      onAir,
      streamChannel({
        live: { ...onAir.live, state: "live", title: "Shelved" },
        showInLibrary: false,
      }),
      streamChannel({ id: "0190a3f2-7c1e-7000-8000-0000000000e3", name: "Offline one" }),
      streamChannel({
        id: "0190a3f2-7c1e-7000-8000-0000000000e4",
        live: { ...onAir.live, state: "upcoming", title: "Soon" },
      }),
    ]);
    await renderInRouter(<LibraryPage />);
    const grid = (await screen.findByText("Big Buck Bunny")).closest("ul") as HTMLElement;
    const first = (await within(grid).findByText("Playing now")).closest("li") as HTMLElement;
    expect(within(grid).getAllByRole("listitem")[0]).toBe(first);
    expect(within(first).getByRole("link", { name: "Playing now" })).toHaveAttribute(
      "href",
      `/streams/${ON_AIR}/watch`,
    );
    expect(within(first).getByText("On air")).toBeInTheDocument();
    expect(within(first).getByText("Twitch · started 1 hour ago")).toBeInTheDocument();
    expect(within(first).getByText("LIVE")).toBeInTheDocument();
    for (const gone of ["Shelved", "Offline one", "Soon"]) {
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
    }
    // Those never checked in the background are checked as the person looks.
    expect(
      calls.some((c) => c.method === "POST" && c.path === "/api/stream-channels/refresh"),
    ).toBe(true);
  });

  it("stay out while a search, a tag or Watched narrows the Library, and of Audio", async () => {
    const cases = [
      <LibraryPage key="q" filters={{ q: "dragon" }} />,
      <LibraryPage key="tag" filters={{ tag: "music" }} />,
      <LibraryPage key="watched" filters={{ watched: false }} />,
      <LibraryPage key="audio" kind="audio" />,
    ];
    for (const page of cases) {
      const calls = serveLive([onAir]);
      const { unmount } = await renderInRouter(page);
      expect(await screen.findByText("Big Buck Bunny")).toBeInTheDocument();
      expect(screen.queryByText("Playing now")).not.toBeInTheDocument();
      expect(calls.some((c) => c.path.startsWith("/api/stream-channels"))).toBe(false);
      unmount();
    }
  });

  it("stay above an empty Library's message", async () => {
    serveLive([onAir], []);
    await renderInRouter(<LibraryPage />);
    expect(await screen.findByText("Nothing here yet.")).toBeInTheDocument();
    expect(await screen.findByText("Playing now")).toBeInTheDocument();
  });

  it("can be hidden from the Library from their menu", async () => {
    const calls = serveLive([onAir]);
    await renderInRouter(<LibraryPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Actions for On air" }));
    await userEvent.click(await screen.findByText("Hide from Library"));
    await waitFor(() => {
      expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ showInLibrary: false });
    });
  });

  it("record the broadcast from their menu, as the stream's page does (Download VOD)", async () => {
    const calls = serveLive([onAir]);
    await renderInRouter(
      <>
        <LibraryPage />
        <Toaster />
      </>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Actions for On air" }));
    await userEvent.click(await screen.findByText("Download VOD"));
    await waitFor(() => {
      const posted = calls.find((c) => c.method === "POST" && c.path === "/api/downloads");
      expect(posted?.body).toEqual({ url: onAir.liveUrl });
    });
    expect(await screen.findByText("Added, checking the link")).toBeInTheDocument();
    // The channels are asked again, so the row grays out while it downloads.
    await waitFor(() => {
      expect(calls.filter((c) => c.path === "/api/stream-channels")).toHaveLength(2);
    });
  });

  it("gray out Download VOD while it is being asked for, before the channels say so", async () => {
    let answer: (r: Response) => void = () => undefined;
    fakeApi({
      "GET /api/library": () => Response.json({ entries: [entry], nextCursor: null }),
      "GET /api/stream-channels": () => Response.json([onAir]),
      "POST /api/downloads": () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    await renderInRouter(<LibraryPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Actions for On air" }));
    await userEvent.click(await screen.findByText("Download VOD"));
    await userEvent.click(await screen.findByRole("button", { name: "Actions for On air" }));
    expect(screen.getByRole("button", { name: "Download VOD" })).toBeDisabled();
    answer(Response.json(probing(onAir.liveUrl), { status: 202 }));
  });

  it("gray out Download VOD in their menu while it's under way, saying why", async () => {
    serveLive([{ ...onAir, vod: "waiting" }]);
    await renderInRouter(<LibraryPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Actions for On air" }));
    const row = screen.getByRole("button", { name: "Download VOD" });
    expect(row).toBeDisabled();
    expect(row).toHaveAccessibleDescription("Waiting for the broadcast to end to download its VOD");
  });
});
