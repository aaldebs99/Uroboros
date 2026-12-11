import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BUNNY,
  entry,
  mod,
  openPalette,
  options,
  REQUEST,
  request,
  selected,
  setup,
  SPRING,
  SPRITE,
  streamRoutes,
  VIEW,
  youtubeResults,
  youtubeRoutes,
} from "../test/searchPalette";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

/** The palette's keys (search/paletteKeys.ts) and its arrows, which go round the list. */
describe("the search palette's keys", () => {
  it("wraps the arrow keys around the list, the top to the bottom and back", async () => {
    setup({ byWords: [entry(1, "Big Buck Bunny"), entry(2, "Bunny bloopers")] });
    await userEvent.type(await openPalette(), "bunny");
    await screen.findByRole("group", { name: "In your library" });
    expect(options()).toHaveLength(4);
    expect(selected()).toBe(0);
    await userEvent.keyboard("{ArrowUp}");
    expect(selected()).toBe(3);
    await userEvent.keyboard("{ArrowDown}");
    expect(selected()).toBe(0);
  });

  // A jump round the list scrolls it, sliding another row under a pointer resting over it: that
  // row takes the highlight only once the pointer moves.
  it("leaves the highlight where the arrows put it when a row slides under a still pointer", async () => {
    setup({ byWords: [entry(1, "Big Buck Bunny"), entry(2, "Bunny bloopers")] });
    await userEvent.type(await openPalette(), "bunny");
    await screen.findByRole("group", { name: "In your library" });
    const rows = screen.getAllByRole("option");
    fireEvent.mouseEnter(rows[2] as HTMLElement);
    expect(selected()).toBe(0);
    fireEvent.pointerMove(rows[2] as HTMLElement);
    expect(selected()).toBe(2);
  });

  it("downloads, opens and streams a YouTube result from its keys, over the browser's", async () => {
    const { calls, router } = setup({}, { ...youtubeRoutes(), ...streamRoutes() });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const field = await youtubeResults();
    for (const row of screen.getAllByRole("option")) {
      expect(row).toHaveAttribute(
        "aria-keyshortcuts",
        "Control+S Control+D Control+O Meta+S Meta+D Meta+O",
      );
    }

    // Ctrl+D downloads the highlighted one (the first), not a bookmark of the page.
    expect(mod(field, "d")).toBe(false);
    expect(
      await within(screen.getAllByRole("option")[0] as HTMLElement).findByText("Queued"),
    ).toBeInTheDocument();
    expect(
      calls.filter((c) => c.path === `/api/downloads/requests/${REQUEST}/queue`).map((c) => c.body),
    ).toEqual([{ entryIds: [SPRING.id] }]);

    // Ctrl+O opens the next one on YouTube, not a file.
    await userEvent.keyboard("{ArrowDown}");
    expect(mod(field, "o")).toBe(false);
    expect(open).toHaveBeenCalledWith(SPRITE.url, "_blank", "noopener,noreferrer");

    // ⌘S (Ctrl+S) streams it and opens the stream, not a save of the page.
    expect(mod(field, "s", { metaKey: true })).toBe(false);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stream/${VIEW}`);
    });
    expect(calls.find((c) => c.method === "POST" && c.path === "/api/streams")?.body).toEqual({
      url: SPRITE.url,
      videoCodecs: [],
    });
    expect(screen.queryByRole("dialog", { name: "Search or download" })).not.toBeInTheDocument();
  });

  it("streams a YouTube result from its Stream button; each button names its key on hover", async () => {
    const { calls, router } = setup({}, { ...youtubeRoutes(), ...streamRoutes() });
    await youtubeResults();
    const first = screen.getAllByRole("option")[0] as HTMLElement;
    // Its buttons are for a pointer, hidden from assistive tech (keyboards have the keys), so
    // they are found by their labels. Pointing at each names it and its key.
    const tips = () => screen.queryAllByRole("tooltip").map((t) => t.textContent);
    const named = [
      ["Stream", "Ctrl S"],
      ["Download", "Ctrl D"],
      ["Open on YouTube", "Ctrl O"],
    ] as const;
    for (const [name, key] of named) {
      await userEvent.hover(within(first).getByLabelText(name));
      await waitFor(() => {
        expect(tips().some((t) => t.includes(name) && t.includes(key))).toBe(true);
      });
    }

    await userEvent.click(within(first).getByLabelText("Stream"));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stream/${VIEW}`);
    });
    expect(calls.find((c) => c.method === "POST" && c.path === "/api/streams")?.body).toEqual({
      url: SPRING.url,
      videoCodecs: [],
    });
    // The row's own click (a download) stayed out of it.
    expect(calls.some((c) => c.path.endsWith("/queue"))).toBe(false);
  });

  it("downloads a pasted link with Ctrl+D from any of its rows, and names its key", async () => {
    const { calls } = setup(
      { byLink: [] },
      {
        "POST /api/downloads": () =>
          Response.json(request({ state: "queued", title: "Big Buck Bunny", url: BUNNY }), {
            status: 202,
          }),
      },
    );
    const field = await openPalette();
    await userEvent.type(field, BUNNY);
    await screen.findByText("That video isn’t in your library yet.");
    const [download, , stream] = screen.getAllByRole("option");
    expect(download).toHaveAttribute("aria-keyshortcuts", "Control+D Meta+D");
    expect(stream).toHaveAttribute("aria-keyshortcuts", "Control+S Meta+S");
    // The highlighted row shows its key.
    expect(within(download as HTMLElement).getByText("Ctrl D")).toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(within(stream as HTMLElement).getByText("Ctrl S")).toBeInTheDocument();
    expect(within(download as HTMLElement).queryByText("Ctrl D")).toBeNull();

    expect(mod(field, "d")).toBe(false);
    expect(await screen.findByText("Big Buck Bunny")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST" && c.path === "/api/downloads")).toEqual([
      { method: "POST", path: "/api/downloads", body: { url: BUNNY } },
    ]);
  });

  it("streams a pasted link with Ctrl+S from any of its rows", async () => {
    const { calls, router } = setup({ byLink: [] }, streamRoutes());
    const field = await openPalette();
    await userEvent.type(field, BUNNY);
    await screen.findByText("That video isn’t in your library yet.");
    expect(mod(field, "s")).toBe(false);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stream/${VIEW}`);
    });
    expect(calls.find((c) => c.method === "POST" && c.path === "/api/streams")?.body).toEqual({
      url: BUNNY,
      videoCodecs: [],
    });
  });

  it("leaves Ctrl+S, Ctrl+D and Ctrl+O to the browser where they have nothing to do", async () => {
    setup({ byWords: [entry(1, "Big Buck Bunny")] });
    const field = await openPalette();
    await userEvent.type(field, "bunny");
    await screen.findByRole("group", { name: "In your library" });
    // A library match, then "Search YouTube for …".
    for (const moves of ["", "{ArrowDown}{ArrowDown}"]) {
      if (moves !== "") await userEvent.keyboard(moves);
      for (const key of ["s", "d", "o"]) expect(mod(field, key)).toBe(true);
    }
    expect(screen.getAllByRole("option")[0]).not.toHaveAttribute("aria-keyshortcuts");
  });
});
