import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeApi } from "@/test/fakeApi";
import { itemFixture } from "@/test/libraryItem";
import { renderInRouter } from "@/test/render";
import { withTextTracks } from "@/test/textTracks";

import { setPreviewSound } from "./previewSound";
import { Suggestions } from "./Suggestions";

let restoreTracks: () => void;
beforeEach(() => {
  restoreTracks = withTextTracks();
});
afterEach(() => {
  restoreTracks();
  setPreviewSound(false);
});

describe("Suggestions", () => {
  it("lists one video per row, its thumbnail growing with the row beside the title", async () => {
    const others = ["Sintel", "Spring", "Charge"].map((title, i) => ({
      ...itemFixture,
      id: `0190a3f2-7c1e-7000-8000-0000000000d${String(i)}`,
      title,
    }));
    fakeApi({
      "GET /api/library": () =>
        Response.json({ entries: [itemFixture, ...others], nextCursor: null }),
    });
    await renderInRouter(<Suggestions currentId={itemFixture.id} />);
    const list = await screen.findByRole("list");
    // A single column: no auto-filled columns side by side.
    expect(list.className).not.toMatch(/grid-cols/);
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    const link = within(rows[0] as HTMLElement).getByRole("link", { name: /Sintel/ });
    const thumbnail = link.firstElementChild;
    // Capped when stacked under the details, filling its 40% beside the player.
    expect(thumbnail).toHaveClass("w-[40%]", "min-w-42", "max-w-80", "@6xl:max-w-none");
    expect(thumbnail?.nextElementSibling).toHaveClass("flex-1");
  });

  it("lists every video when none is playing (beside a stream)", async () => {
    fakeApi({
      "GET /api/library": () => Response.json({ entries: [itemFixture], nextCursor: null }),
    });
    await renderInRouter(<Suggestions />);
    expect(within(await screen.findByRole("list")).getAllByRole("listitem")).toHaveLength(1);
  });

  it("leaves out what the person's playlists or channels hide, as their library does", async () => {
    const shown = { ...itemFixture, id: "0190a3f2-7c1e-7000-8000-0000000000d0", title: "Sintel" };
    const hidden = { ...itemFixture, id: "0190a3f2-7c1e-7000-8000-0000000000d1", title: "Hidden" };
    // The server keeps hidden entries out only when asked for `hidden=false`.
    fakeApi({
      "GET /api/library": (_init, url) =>
        Response.json({
          entries: url.searchParams.get("hidden") === "false" ? [shown] : [shown, hidden],
          nextCursor: null,
        }),
    });
    await renderInRouter(<Suggestions />);
    const list = await screen.findByRole("list");
    expect(within(list).getByRole("link", { name: /Sintel/ })).toBeInTheDocument();
    expect(within(list).queryByRole("link", { name: /Hidden/ })).toBeNull();
  });

  /** The suggestions beside `itemFixture` playing: Sintel, and the API's other answers. */
  async function besidePlaying(routes: Parameters<typeof fakeApi>[0] = {}) {
    const sintel = { ...itemFixture, id: "0190a3f2-7c1e-7000-8000-0000000000d0", title: "Sintel" };
    const calls = fakeApi({
      "GET /api/library": () => Response.json({ entries: [itemFixture, sintel], nextCursor: null }),
      ...routes,
    });
    await renderInRouter(<Suggestions currentId={itemFixture.id} />);
    const row = (await screen.findAllByRole("listitem"))[0] as HTMLElement;
    return { calls, sintel, row };
  }

  it("plays a row's hover preview, always starting muted beside the player", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    // Unmuted on an earlier preview in this tab: beside the player it still starts silent.
    setPreviewSound(true);
    const id = "0190a3f2-7c1e-7000-8000-0000000000d0";
    const previewUrl = `/api/library/${id}/preview`;
    const { row } = await besidePlaying({
      [`GET /api/library/${id}`]: () =>
        Response.json({ ...itemFixture, id, title: "Sintel", previewUrl }),
    });
    const thumbnail = within(row).getByRole("link", { name: /Sintel/ }).firstElementChild;
    fireEvent.pointerEnter(thumbnail as HTMLElement, { pointerType: "mouse" });
    const video = await waitFor(() => {
      const v = row.querySelector<HTMLVideoElement>("video[data-preview-video]");
      expect(v).not.toBeNull();
      return v as HTMLVideoElement;
    });
    expect(video).toHaveAttribute("src", previewUrl);
    expect(video.muted).toBe(true);
    expect(video).toBeInTheDocument();
  });

  it("has each video's ⋮, the library tile's rows, beside its row's link", async () => {
    const { row } = await besidePlaying();
    const link = within(row).getByRole("link", { name: /Sintel/ });
    const trigger = within(row).getByRole("button", { name: "Actions for Sintel" });
    // A button can't sit in a link: it is the row's other child, over its corner.
    expect(link.contains(trigger)).toBe(false);
    // Top right of the row from md up, bottom right on a phone.
    expect(trigger).toHaveClass("absolute", "right-0", "md:top-0", "max-md:bottom-0");
    await userEvent.click(trigger);
    for (const name of ["Save", "Save to playlist", "Mark as watched", "Remove"]) {
      expect(screen.getByRole(name === "Save" ? "link" : "button", { name })).toBeInTheDocument();
    }
  });

  it("removes one after asking", async () => {
    const { calls, sintel, row } = await besidePlaying({
      "DELETE /api/library/0190a3f2-7c1e-7000-8000-0000000000d0": () =>
        new Response(null, { status: 204 }),
    });
    await userEvent.click(within(row).getByRole("button", { name: "Actions for Sintel" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    await userEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(
        calls.some((c) => c.method === "DELETE" && c.path === `/api/library/${sintel.id}`),
      ).toBe(true);
    });
  });

  it("saves one to a playlist", async () => {
    const { row } = await besidePlaying({ "GET /api/playlists": () => Response.json([]) });
    await userEvent.click(within(row).getByRole("button", { name: "Actions for Sintel" }));
    await userEvent.click(screen.getByRole("button", { name: "Save to playlist" }));
    const dialog = await screen.findByRole("dialog", { name: "Save to playlist" });
    expect(dialog).toHaveAccessibleDescription("Sintel");
  });
});
