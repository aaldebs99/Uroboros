import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import { DESKTOP_QUERY } from "@/lib/media";
import { fakeApi, type Handler } from "@/test/fakeApi";
import { entryFixture } from "@/test/libraryEntry";
import { renderInRouter } from "@/test/render";

import { LibraryGrid } from "./LibraryGrid";

/**
 * Select mode on a library grid (docs/library.md#editing-several-at-once): tick videos, then edit,
 * save to playlists, mark watched or remove them at once.
 */

const A = "0190a3f2-7c1e-7000-8000-00000000000a";
const B = "0190a3f2-7c1e-7000-8000-00000000000b";
const P1 = "0190a3f2-7c1e-7000-8000-0000000000f1";
const P2 = "0190a3f2-7c1e-7000-8000-0000000000f2";

const alpha = entryFixture({
  id: A,
  title: "Alpha",
  channel: "Blender",
  tags: ["live", "music"],
  progress: { position: 596, duration: 596, watched: true },
  playlistIds: [P1, P2],
});
const beta = entryFixture({
  id: B,
  title: "Beta",
  channel: "NASA",
  tags: ["music"],
  playlistIds: [P2],
});

const playlist = (id: string, name: string) => ({
  id,
  kind: "manual",
  name,
  count: 1,
  coverThumbnailUrl: null,
  url: null,
  updatedAt: "2026-12-01T00:00:00.000Z",
  hideFromLibrary: false,
});

function desktop() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === DESKTOP_QUERY,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  toast.dismiss();
});

/** The grid over Alpha and Beta (`nextCursor` when more are still to load), on a desktop. */
async function grid(routes: Record<string, Handler> = {}, nextCursor: string | null = null) {
  desktop();
  const calls = fakeApi({
    "GET /api/library": () => Response.json({ entries: [alpha, beta], nextCursor }),
    "GET /api/library/channels": () => Response.json([]),
    "GET /api/playlists": () => Response.json([playlist(P1, "Favorites"), playlist(P2, "Later")]),
    "POST /api/library/bulk/edit": () => new Response(null, { status: 204 }),
    "POST /api/library/bulk/delete": () => new Response(null, { status: 204 }),
    ...routes,
  });
  await renderInRouter(
    <>
      <LibraryGrid filters={{}} empty={<p>nothing</p>} />
      <Toaster />
    </>,
  );
  return calls;
}

const bar = () => screen.getByRole("group", { name: "Selected videos" });

async function pick(...titles: string[]) {
  await userEvent.click(await screen.findByRole("button", { name: "Select" }));
  for (const t of titles)
    await userEvent.click(screen.getByRole("checkbox", { name: `Select ${t}` }));
}

const posted = (calls: ReturnType<typeof fakeApi>, path: string) =>
  calls.filter((c) => c.method === "POST" && c.path === path).map((c) => c.body);

describe("selecting videos in a library grid", () => {
  it("ticks tiles into the bar's count, with no links or menus until select mode ends", async () => {
    await grid();
    expect(await screen.findByText("2 videos")).toBeInTheDocument();
    await pick("Beta");
    expect(within(bar()).getByText("1 of 2 selected")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions for Alpha" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Alpha" })).not.toBeInTheDocument();
    await userEvent.click(within(bar()).getByRole("button", { name: "Leave select mode" }));
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actions for Alpha" })).toBeInTheDocument();
  });

  it("hides a tile's SponsorBlock label in select mode, where its checkbox sits", async () => {
    const labeled = { ...alpha, sponsorLabel: "sponsor" as const };
    await grid({
      "GET /api/library": () => Response.json({ entries: [labeled, beta], nextCursor: null }),
    });
    await screen.findByText("2 videos");
    expect(document.querySelector('[data-sponsor-label="sponsor"]')).toBeInTheDocument();
    await pick();
    expect(screen.getByRole("checkbox", { name: "Select Alpha" })).toBeInTheDocument();
    expect(document.querySelector("[data-sponsor-label]")).not.toBeInTheDocument();
  });

  it("names a tile's SponsorBlock label for screen readers, whose thumbnail is hidden from them", async () => {
    const labeled = { ...alpha, sponsorLabel: "selfpromo" as const };
    await grid({
      "GET /api/library": () => Response.json({ entries: [labeled, beta], nextCursor: null }),
    });
    await screen.findByText("2 videos");
    const heard = screen
      .getAllByText(/Self-promotion/)
      .filter((e) => e.closest('[aria-hidden="true"]') === null);
    expect(heard.map((e) => e.textContent)).toEqual(["SponsorBlock label: Self-promotion"]);
  });

  it("over a library with more to load, counts only the picks and selects all shown", async () => {
    await grid({}, "next");
    await userEvent.click(await screen.findByRole("button", { name: "Select" }));
    expect(screen.queryByText("2 videos")).not.toBeInTheDocument();
    await userEvent.click(within(bar()).getByRole("button", { name: "Select all shown" }));
    expect(within(bar()).getByText("2 selected")).toBeInTheDocument();
  });

  it("marks watched only those not watched, and is off when all are", async () => {
    const calls = await grid();
    await pick("Alpha");
    expect(within(bar()).getByRole("button", { name: "Mark as watched" })).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select Beta" }));
    await userEvent.click(within(bar()).getByRole("button", { name: "Mark as watched" }));
    await waitFor(() => {
      expect(posted(calls, "/api/library/bulk/edit")).toEqual([
        { items: [{ id: B, patch: { watched: true } }] },
      ]);
    });
    await userEvent.click(within(bar()).getByRole("button", { name: "Mark as unwatched" }));
    await waitFor(() => {
      expect(posted(calls, "/api/library/bulk/edit")[1]).toEqual({
        items: [{ id: A, patch: { watched: false } }],
      });
    });
  });

  it("removes them once asked, and leaves select mode", async () => {
    const calls = await grid();
    await pick("Alpha", "Beta");
    await userEvent.click(within(bar()).getByRole("button", { name: "Remove" }));
    const ask = await screen.findByRole("alertdialog", { name: "Remove 2 videos?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(posted(calls, "/api/library/bulk/delete")).toEqual([{ ids: [A, B] }]);
    });
    expect(await screen.findByRole("button", { name: "Select" })).toBeInTheDocument();
  });

  it("edits their channel and tags together, each video sent only its own changes", async () => {
    const calls = await grid();
    await pick("Alpha", "Beta");
    await userEvent.click(within(bar()).getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit 2 videos" });
    expect(within(dialog).getByRole("combobox", { name: "Channel" })).toHaveAttribute(
      "placeholder",
      "Mixed",
    );
    const live = within(dialog).getByRole("checkbox", { name: "live" });
    expect((live as HTMLInputElement).indeterminate).toBe(true);
    const music = within(dialog).getByRole("checkbox", { name: "music" });
    expect(music).toBeChecked();
    expect(within(dialog).getByRole("button", { name: /^Save/ })).toBeDisabled();
    await userEvent.click(music);
    await userEvent.type(within(dialog).getByRole("combobox", { name: "Channel" }), "Space");
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: "Add a tag" }),
      "Fresh{Enter}",
    );
    expect(within(dialog).getByText("Will change: Channel, Tags")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save 2 videos" }));
    await waitFor(() => {
      expect(posted(calls, "/api/library/bulk/edit")).toEqual([
        {
          items: [
            { id: A, patch: { details: { creator: "Space" }, tags: ["fresh", "live"] } },
            { id: B, patch: { details: { creator: "Space" }, tags: ["fresh"] } },
          ],
        },
      ]);
    });
    expect(await screen.findByText("Saved 2 videos.")).toBeInTheDocument();
  });

  it("keeps the changes for the rest when one video went meanwhile, its save refused", async () => {
    let gone = false;
    const calls = await grid({
      "GET /api/library": () =>
        Response.json({ entries: gone ? [beta] : [alpha, beta], nextCursor: null }),
      "POST /api/library/bulk/edit": () => {
        if (gone) return new Response(null, { status: 204 });
        // Alpha was removed in another tab: the save names it, so it is refused whole.
        gone = true;
        return Response.json(
          { code: "not_found", message: "no such library entry" },
          { status: 404 },
        );
      },
    });
    await pick("Alpha", "Beta");
    await userEvent.click(within(bar()).getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit 2 videos" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Add a tag" }), "kept{Enter}");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save 2 videos" }));
    expect(await screen.findByText("no such library entry")).toBeInTheDocument();
    const save = await within(dialog).findByRole("button", { name: "Save 1 video" });
    await userEvent.click(save);
    await waitFor(() => {
      expect(posted(calls, "/api/library/bulk/edit")[1]).toEqual({
        items: [{ id: B, patch: { tags: ["kept", "music"] } }],
      });
    });
  });

  it("saves to a playlist holding some of them, and takes all out of one holding all", async () => {
    const calls = await grid({
      [`POST /api/playlists/${P1}/items`]: () => new Response(null, { status: 204 }),
      [`POST /api/playlists/${P2}/items/remove`]: () => new Response(null, { status: 204 }),
    });
    await pick("Alpha", "Beta");
    await userEvent.click(within(bar()).getByRole("button", { name: "Save to playlist" }));
    const dialog = await screen.findByRole("dialog", { name: "Save to playlist" });
    const favorites = await within(dialog).findByRole("checkbox", { name: "Favorites" });
    expect((favorites as HTMLInputElement).indeterminate).toBe(true);
    await userEvent.click(favorites);
    await waitFor(() => {
      expect(posted(calls, `/api/playlists/${P1}/items`)).toEqual([{ entryIds: [A, B] }]);
    });
    const later = within(dialog).getByRole("checkbox", { name: "Later" });
    expect(later).toBeChecked();
    await userEvent.click(later);
    await waitFor(() => {
      expect(posted(calls, `/api/playlists/${P2}/items/remove`)).toEqual([{ ids: [A, B] }]);
    });
  });
});
