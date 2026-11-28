import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import { fakeApi, type Handler } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";

import { ClipsPage } from "./ClipsPage";

/** Library › Clips (docs/sharing.md#clips): the person's saved clips, each opening its video at it. */

const entry = (id: string, title: string) => ({
  id,
  mediaId: "0190a3f2-7c1e-7000-8000-0000000000e9",
  title,
  channel: "Blender",
  uploadDate: null,
  duration: 596,
  thumbnailUrl: null,
  previewUrl: null,
  hasVideo: true,
  profileName: null,
  origin: "download",
  sizeBytes: 1,
  container: "mp4",
  addedAt: "2026-11-26T00:00:00.000Z",
  progress: null,
  tags: [],
  kept: false,
  subscription: null,
  channelKey: null,
});

const VIDEO = "0190a3f2-7c1e-7000-8000-0000000000e1";
const BEACH = "0190a3f2-7c1e-7000-8000-0000000000c1";
const beach = {
  id: BEACH,
  start: 62,
  end: 90,
  name: "The beach",
  savedAt: "2026-11-28T00:00:00.000Z",
  entry: entry(VIDEO, "Holiday"),
};
const unnamed = {
  id: "0190a3f2-7c1e-7000-8000-0000000000c2",
  start: 10,
  end: 15,
  name: null,
  savedAt: "2026-11-27T00:00:00.000Z",
  entry: entry("0190a3f2-7c1e-7000-8000-0000000000e2", "Sintel"),
};

const info = (): Response =>
  Response.json({ name: "uroboros", version: "0.0.0", publicBaseUrl: null, clips: true });

const show = (routes: Record<string, Handler>) => {
  const calls = fakeApi({ "GET /api/info": info, ...routes });
  return {
    calls,
    rendered: renderInRouter(
      <>
        <ClipsPage />
        <Toaster />
      </>,
    ),
  };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Library › Clips", () => {
  it("lists each clip by its own name or its video's title, with its range, opening the video at it", async () => {
    show({ "GET /api/library/clips": () => Response.json([beach, unnamed]) });
    const named = await screen.findByRole("link", { name: "The beach" });
    expect(named).toHaveAttribute("href", `/library/${VIDEO}?t=62&end=90`);
    const row = named.closest("li") as HTMLElement;
    expect(row).toHaveTextContent("1:02–1:30 · Blender");
    // A named clip still says which video it is of; its badge is the clip's length.
    expect(row).toHaveTextContent("Holiday");
    expect(row).toHaveTextContent("0:28");
    const other = screen.getByRole("link", { name: "Sintel" }).closest("li") as HTMLElement;
    expect(other).toHaveTextContent("0:10–0:15 · Blender");
  });

  it("says how a clip gets here when there are none", async () => {
    show({ "GET /api/library/clips": () => Response.json([]) });
    expect(await screen.findByRole("heading", { name: "No clips yet." })).toBeInTheDocument();
    expect(screen.getByText(/save or share it/)).toBeInTheDocument();
  });

  it("renames a clip apart from its video, and back to the video's title", async () => {
    const sent: unknown[] = [];
    show({
      "GET /api/library/clips": () => Response.json([beach]),
      [`PATCH /api/library/clips/${BEACH}`]: (init) => {
        const body = JSON.parse(init?.body as string) as { name: string | null };
        sent.push(body);
        return Response.json({ ...beach, name: body.name });
      },
    });
    const rename = async () => {
      await userEvent.click(await screen.findByRole("button", { name: /^Actions for / }));
      await userEvent.click(await screen.findByRole("button", { name: "Rename" }));
      return screen.findByRole("dialog", { name: "Rename clip" });
    };
    let dialog = await rename();
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("The beach");
    expect(dialog).toHaveTextContent("Holiday");
    await userEvent.clear(name);
    await userEvent.type(name, "Sunset");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(sent).toEqual([{ name: "Sunset" }]);
    });
    dialog = await rename();
    await userEvent.clear(within(dialog).getByRole("textbox", { name: "Name" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(sent).toEqual([{ name: "Sunset" }, { name: null }]);
    });
  });

  it("removes a clip once asked, leaving its video", async () => {
    let left = [beach];
    const { calls } = show({
      "GET /api/library/clips": () => Response.json(left),
      [`DELETE /api/library/clips/${BEACH}`]: () => {
        left = [];
        return new Response(null, { status: 204 });
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Actions for The beach" }));
    await userEvent.click(await screen.findByRole("button", { name: "Remove" }));
    const confirm = await screen.findByRole("alertdialog", {
      name: 'Remove "The beach" from Clips?',
    });
    expect(confirm).toHaveTextContent("Holiday stays in your library.");
    await userEvent.click(within(confirm).getByRole("button", { name: "Remove" }));
    expect(await screen.findByRole("heading", { name: "No clips yet." })).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual([
      `/api/library/clips/${BEACH}`,
    ]);
  });
});
