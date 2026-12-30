import type { LibraryPageEntry } from "@uroboros/contract";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { fakeApi, type Handler } from "@/test/fakeApi";
import { itemFixture } from "@/test/libraryItem";
import { renderInRouter } from "@/test/render";

import { LibraryGrid } from "./LibraryGrid";

describe("LibraryGrid", () => {
  it("says why a search was refused, at once, without asking again", async () => {
    const calls = fakeApi({
      "GET /api/library": () =>
        Response.json({ code: "bad_request", message: "that search is too long" }, { status: 400 }),
    });
    await renderInRouter(<LibraryGrid filters={{ q: "dragons" }} empty={<p>nothing</p>} />);
    expect(await screen.findByText("that search is too long")).toBeInTheDocument();
    expect(calls.filter((c) => c.path === "/api/library")).toHaveLength(1);
    expect(screen.queryByText("nothing")).not.toBeInTheDocument();
  });

  it("asks once more before it shows a failed listing", async () => {
    const calls = fakeApi({
      "GET /api/library": () =>
        Response.json({ code: "internal", message: "boom" }, { status: 500 }),
    });
    await renderInRouter(<LibraryGrid filters={{}} empty={<p>nothing</p>} />);
    // After one retry, a second later by TanStack's default.
    expect(await screen.findByRole("paragraph")).toHaveClass("text-destructive");
    expect(calls.filter((c) => c.path === "/api/library")).toHaveLength(2);
  });
});

const ID = "0190a3f2-7c1e-7000-8000-000000000001";

const tile = (over: Partial<LibraryPageEntry> = {}): LibraryPageEntry => ({
  id: ID,
  mediaId: "0190a3f2-7c1e-7000-9000-000000000001",
  title: "Video 1",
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
  channelKey: "a2V5",
  webpageUrl: null,
  sponsorSegmentsRefetchable: false,
  refetchable: false,
  playlistIds: [],
  sponsorLabel: null,
  ...over,
});

const retained = { id: "0190a3f2-7c1e-7000-8000-00000000aaaa", title: "NASA", hasRetention: true };

/** The grid with `entry` alone, its ⋮ menu open (a bottom sheet: jsdom has no `md` width). */
async function openMenu(entry: LibraryPageEntry, routes: Record<string, Handler> = {}) {
  const calls = fakeApi({
    "GET /api/library": () => Response.json({ entries: [entry], nextCursor: null }),
    ...routes,
  });
  await renderInRouter(<LibraryGrid filters={{}} empty={<p>nothing</p>} />);
  await userEvent.click(await screen.findByRole("button", { name: `Actions for ${entry.title}` }));
  return {
    calls,
    sheet: await screen.findByRole("dialog", { name: `Actions for ${entry.title}` }),
  };
}

const rows = (sheet: HTMLElement) =>
  within(sheet)
    .getAllByRole("listitem")
    .map((li) => li.textContent);

describe("a library tile's ⋮ menu", () => {
  it("offers what the watch page's does, after Save and Save to playlist", async () => {
    const { sheet } = await openMenu(
      tile({
        subscription: retained,
        webpageUrl: "https://www.youtube.com/watch?v=one",
        sponsorSegmentsRefetchable: true,
      }),
    );
    expect(rows(sheet)).toEqual([
      "Save",
      "Save to playlist",
      "Mark as watched",
      "Mark as unwatched",
      "Keep",
      "Edit details",
      "Open on original site",
      "Refresh SponsorBlock segments",
      "Remove",
    ]);
  });

  it("keeps a video its subscription's retention could remove, and lets it go again", async () => {
    const { calls, sheet } = await openMenu(tile({ subscription: retained }), {
      [`PUT /api/library/${ID}/kept`]: () => new Response(null, { status: 204 }),
    });
    const keep = within(sheet).getByRole("button", { name: "Keep" });
    expect(keep).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(keep);
    await waitFor(() => {
      expect(calls.find((c) => c.method === "PUT")).toEqual({
        method: "PUT",
        path: `/api/library/${ID}/kept`,
        body: { kept: true },
      });
    });
  });

  it("shows a kept video checked", async () => {
    const { sheet } = await openMenu(tile({ subscription: retained, kept: true }));
    expect(within(sheet).getByRole("button", { name: "Keep" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("offers no Keep where nothing could remove the video", async () => {
    for (const subscription of [null, { ...retained, hasRetention: false }]) {
      const { sheet } = await openMenu(tile({ subscription }));
      expect(rows(sheet)).not.toContain("Keep");
      await userEvent.keyboard("{Escape}");
    }
  });

  it("opens the video's page on its site in a new tab, where it has one", async () => {
    const { sheet } = await openMenu(tile({ webpageUrl: "https://www.youtube.com/watch?v=one" }));
    const link = within(sheet).getByRole("link", { name: "Open on original site" });
    expect(link).toHaveAttribute("href", "https://www.youtube.com/watch?v=one");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("offers neither the original site nor a SponsorBlock refetch where there is none", async () => {
    const { sheet } = await openMenu(tile());
    expect(rows(sheet)).not.toContain("Open on original site");
    expect(rows(sheet)).not.toContain("Refresh SponsorBlock segments");
  });

  it("fetches the SponsorBlock segments again where the file allows it", async () => {
    const { calls, sheet } = await openMenu(tile({ sponsorSegmentsRefetchable: true }), {
      [`POST /api/library/${ID}/skip-segments/refetch`]: () => new Response(null, { status: 202 }),
    });
    await userEvent.click(
      within(sheet).getByRole("button", { name: "Refresh SponsorBlock segments" }),
    );
    await waitFor(() => {
      expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/refetch"))).toBe(true);
    });
  });

  it("fetches the video again as a new version where it can be", async () => {
    const { calls, sheet } = await openMenu(tile({ refetchable: true }), {
      [`POST /api/library/${ID}/refetch`]: () =>
        Response.json({ downloadId: "0190a3f2-7c1e-7000-8000-000000000099" }, { status: 202 }),
    });
    await userEvent.click(within(sheet).getByRole("button", { name: "Refetch" }));
    await waitFor(() => {
      expect(
        calls.some((c) => c.method === "POST" && c.path === `/api/library/${ID}/refetch`),
      ).toBe(true);
    });
  });

  it("offers no Refetch where the video can't be fetched again", async () => {
    const { sheet } = await openMenu(tile());
    expect(rows(sheet)).not.toContain("Refetch");
  });

  it("marks a watched video unwatched", async () => {
    const { calls, sheet } = await openMenu(
      tile({ progress: { position: 596, duration: 596, watched: true } }),
      { [`PUT /api/library/${ID}/watched`]: () => new Response(null, { status: 204 }) },
    );
    expect(within(sheet).getByRole("button", { name: "Mark as watched" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await userEvent.click(within(sheet).getByRole("button", { name: "Mark as unwatched" }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ watched: false });
    });
  });

  it("edits the details, the form filled in from the video's item", async () => {
    const { calls, sheet } = await openMenu(tile(), {
      [`GET /api/library/${ID}`]: () =>
        Response.json({ ...itemFixture, id: ID, personalEditable: true }),
    });
    await userEvent.click(within(sheet).getByRole("button", { name: "Edit details" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit details" });
    expect(await within(dialog).findByLabelText("Title")).toHaveValue(itemFixture.title);
    expect(calls.some((c) => c.method === "GET" && c.path === `/api/library/${ID}`)).toBe(true);
  });
});
