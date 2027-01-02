import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { fakeApi } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";

import { LibraryPage } from "./LibraryPage";
import { StillPicture } from "./StillPicture";

/** A search's results (docs/library.md "Search"): where each matched, and where it opens. */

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

describe("a search's results", () => {
  it("takes the one match a replica that lists none says", async () => {
    const said = {
      ...entry,
      id: "0190a3f2-7c1e-7000-8000-0000000000c1",
      title: "Lecture",
      match: {
        in: "captions",
        snippet: [
          { text: "and then the ", mark: false },
          { text: "dragon", mark: true },
        ],
        start: 754.6,
      },
    };
    const written = {
      ...entry,
      id: "0190a3f2-7c1e-7000-8000-0000000000c2",
      title: "Talk",
      match: {
        in: "description",
        snippet: [
          { text: "…met a ", mark: false },
          { text: "dragon", mark: true },
        ],
        start: null,
      },
    };
    const titled = { ...entry, match: null };
    fakeApi({
      "GET /api/library": () =>
        Response.json({ entries: [said, written, titled], nextCursor: null }),
    });
    await renderInRouter(<LibraryPage filters={{ q: "dragon" }} />);
    const timed = await screen.findByRole("link", { name: /Captions · 12:35/ });
    expect(timed).toHaveAttribute("href", `/library/${said.id}?t=754`);
    const mark = timed.querySelector("mark");
    expect(mark?.textContent).toBe("dragon");
    // Body text on the soft accent: the accent's own text color on it is under AA at this size.
    expect(mark?.className).toMatch(/\btext-foreground\b/);
    const described = screen.getByText("Description");
    expect(described.closest("a")).toBeNull();
    expect(described.closest("p")?.textContent).toBe("Description · …met a dragon");
    // A title match shows nothing more: the tile has the title.
    const tiles = screen.getAllByRole("listitem");
    expect(
      within(tiles[2] ?? document.body).queryByText(/Captions|Description|Chapter/),
    ).toBeNull();
  });

  /** `text` with `word` marked, as the server sends a whole title or a line around a match. */
  const words = (text: string, word: string) =>
    text
      .split(word)
      .flatMap((part, i) => [
        ...(i === 0 ? [] : [{ text: word, mark: true }]),
        ...(part === "" ? [] : [{ text: part, mark: false }]),
      ]);
  const hit = (source: string, text: string, start: number | null = null) => ({
    in: source,
    snippet: words(text, "comet"),
    start,
  });

  it("lists every place a search matched, and the tile opens at the strongest one's moment", async () => {
    const sky = {
      ...entry,
      title: "The night sky",
      matches: [
        hit("chapter", "The comet rises", 90.4),
        hit("captions", "there goes the comet", 95),
        hit("description", "With a comet"),
      ],
    };
    fakeApi({
      "GET /api/library": () => Response.json({ entries: [sky], nextCursor: null }),
    });
    await renderInRouter(<LibraryPage filters={{ q: "comet" }} />);
    const title = await screen.findByRole("link", { name: "The night sky" });
    expect(title).toHaveAttribute("href", `/library/${sky.id}?t=90`);
    const tile = title.closest("li");
    // Its thumbnail too, which only a pointer uses.
    expect(tile?.querySelector("a[aria-hidden]")).toHaveAttribute(
      "href",
      `/library/${sky.id}?t=90`,
    );
    expect(screen.getByRole("link", { name: /^Chapter · 1:30/ })).toHaveAttribute(
      "href",
      `/library/${sky.id}?t=90`,
    );
    expect(screen.getByRole("link", { name: /^Captions · 1:35/ })).toHaveAttribute(
      "href",
      `/library/${sky.id}?t=95`,
    );
    expect(screen.getByText("Description").closest("p")?.textContent).toBe(
      "Description · With a comet",
    );
  });

  it("marks the words in a title or a channel, and such a match resumes as ever", async () => {
    const facts = {
      ...entry,
      title: "All comet facts",
      matches: [hit("title", "All comet facts"), hit("captions", "a comet is ice", 7)],
    };
    const watch = {
      ...entry,
      id: "0190a3f2-7c1e-7000-8000-0000000000c3",
      title: "Shooting stars",
      channel: "comet watch",
      matches: [hit("channel", "comet watch")],
    };
    fakeApi({
      "GET /api/library": () => Response.json({ entries: [facts, watch], nextCursor: null }),
    });
    await renderInRouter(<LibraryPage filters={{ q: "comet" }} />);
    const title = await screen.findByRole("link", { name: "All comet facts" });
    expect(title.querySelector("mark")?.textContent).toBe("comet");
    expect(title).toHaveAttribute("href", `/library/${facts.id}`);
    // What was said still opens at its moment.
    expect(screen.getByRole("link", { name: /^Captions · 0:07/ })).toHaveAttribute(
      "href",
      `/library/${facts.id}?t=7`,
    );
    const channel = screen.getByText("comet", { selector: "mark", ignore: "a mark" });
    expect(channel.parentElement?.textContent).toBe("comet watch");
    for (const tile of screen.getAllByRole("listitem"))
      expect(within(tile).queryByText(/^Channel|^Title/)).toBeNull();
  });

  it("shows the still a picture was found by, in place of the thumbnail, and opens there", async () => {
    const beach = {
      ...entry,
      title: "Untitled 7",
      thumbnailUrl: "/api/library/x/thumbnail",
      matches: [
        {
          in: "picture",
          snippet: [],
          start: 754,
          still: { gridUrl: `/api/library/${entry.id}/scrub/3`, at: 13, width: 320, height: 180 },
        },
        hit("captions", "there goes the comet", 95),
      ],
    };
    fakeApi({
      "GET /api/library": () => Response.json({ entries: [beach], nextCursor: null }),
    });
    await renderInRouter(<LibraryPage filters={{ q: "comet" }} />);
    const title = await screen.findByRole("link", { name: "Untitled 7" });
    expect(title).toHaveAttribute("href", `/library/${beach.id}?t=754`);
    const tile = title.closest("li");
    const still = tile?.querySelector<HTMLElement>("[data-still]");
    expect(still?.style.backgroundImage).toBe(`url("/api/library/${entry.id}/scrub/3")`);
    // The 14th of a grid five across: the fourth column of the third row.
    expect(still?.style.backgroundPosition).toBe("75% 50%");
    expect(tile?.querySelector("img")).toBeNull();
    expect(screen.getByRole("link", { name: "In the picture · 12:34" })).toHaveAttribute(
      "href",
      `/library/${beach.id}?t=754`,
    );
    expect(screen.getByRole("link", { name: /^Captions · 1:35/ })).toBeInTheDocument();
  });

  it("crops a still of another shape to the tile, as a thumbnail is, and never stretches it", () => {
    const shown = (width: number, height: number) => {
      const view = render(<StillPicture still={{ gridUrl: "/g", at: 0, width, height }} />);
      const still = view.container.querySelector<HTMLElement>("[data-still]");
      const found = { style: still?.getAttribute("style") ?? "", classes: still?.className ?? "" };
      view.unmount();
      return found;
    };
    const upright = shown(180, 320);
    expect(upright.style).toContain("aspect-ratio: 180 / 320");
    expect(upright.classes).toMatch(/\bw-full\b/);
    const wide = shown(320, 136);
    expect(wide.style).toContain("aspect-ratio: 320 / 136");
    expect(wide.classes).toMatch(/\bh-full\b/);
  });

  it("keeps the thumbnail when the words found it first", async () => {
    const both = {
      ...entry,
      thumbnailUrl: "/api/library/x/thumbnail",
      matches: [
        hit("title", "comet"),
        {
          in: "picture",
          snippet: [],
          start: 8,
          still: { gridUrl: "/g", at: 0, width: 2, height: 2 },
        },
      ],
    };
    fakeApi({
      "GET /api/library": () => Response.json({ entries: [both], nextCursor: null }),
    });
    await renderInRouter(<LibraryPage filters={{ q: "comet" }} />);
    const title = await screen.findByRole("link", { name: "comet" });
    expect(title.closest("li")?.querySelector("img")).not.toBeNull();
    expect(screen.getByRole("link", { name: "In the picture · 0:08" })).toBeInTheDocument();
  });

  it("offers the pictures as a place to look in only where the server looks there", async () => {
    const info = (smartSearch: boolean) =>
      fakeApi({
        "GET /api/library": () => Response.json({ entries: [entry], nextCursor: null }),
        "GET /api/info": () =>
          Response.json({ name: "uroboros", version: "1", publicBaseUrl: null, smartSearch }),
      });
    info(false);
    const without = await renderInRouter(<LibraryPage filters={{ q: "comet" }} />);
    await screen.findByText("Big Buck Bunny");
    expect(screen.queryByRole("button", { name: "In the picture" })).toBeNull();
    without.unmount();

    info(true);
    const onFilters = vi.fn();
    await renderInRouter(<LibraryPage filters={{ q: "comet" }} onFilters={onFilters} />);
    await userEvent.click(await screen.findByRole("button", { name: "In the picture" }));
    expect(onFilters).toHaveBeenLastCalledWith({ q: "comet", in: "picture" });
  });

  it("still says an old address is kept to the pictures once they aren't looked in", async () => {
    fakeApi({
      "GET /api/library": () => Response.json({ entries: [], nextCursor: null }),
      "GET /api/info": () =>
        Response.json({ name: "uroboros", version: "1", publicBaseUrl: null, smartSearch: false }),
    });
    await renderInRouter(<LibraryPage filters={{ q: "comet", in: "picture" }} />);
    const chip = await screen.findByRole("button", { name: "In the picture" });
    expect(chip).toHaveAttribute("aria-pressed", "true");
  });

  it("narrows a search to one place, and only a search", async () => {
    fakeApi({
      "GET /api/library": () => Response.json({ entries: [entry], nextCursor: null }),
    });
    const onFilters = vi.fn();
    const view = await renderInRouter(
      <LibraryPage filters={{ q: "comet", in: "captions", watched: true }} onFilters={onFilters} />,
    );
    const looks = await screen.findByRole("toolbar", { name: "Search in" });
    expect([...looks.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Everything",
      "Title or channel",
      "Chapters",
      "Captions",
      "Descriptions",
    ]);
    expect(screen.getByRole("button", { name: "Captions" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await userEvent.click(screen.getByRole("button", { name: "Chapters" }));
    expect(onFilters).toHaveBeenLastCalledWith({ q: "comet", in: "chapter", watched: true });
    await userEvent.click(screen.getByRole("button", { name: "Everything" }));
    expect(onFilters).toHaveBeenLastCalledWith({ q: "comet", watched: true });
    // Without the search there is no place to look in.
    await userEvent.click(screen.getByRole("button", { name: "Remove filter: “comet”" }));
    expect(onFilters).toHaveBeenLastCalledWith({ watched: true });
    view.unmount();

    await renderInRouter(<LibraryPage />);
    await screen.findByText("Big Buck Bunny");
    expect(screen.queryByRole("toolbar", { name: "Search in" })).toBeNull();
  });
});
