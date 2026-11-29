import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { createAppRouter } from "@/router";
import { fakeApi, type Handler } from "@/test/fakeApi";
import { ITEM_ID as ID, itemFixture as item } from "@/test/libraryItem";

/**
 * A link opening the whole video at a clip (docs/sharing.md#clips), `/library/<id>?t=&end=`: the
 * watch page starts at the clip and the player marks it; with clips off on the server, only `t`
 * counts, as before.
 */

vi.mock("./playable", () => ({
  canPlayOriginal: () => true,
  hasNativeHls: () => false,
  capabilities: () => ({ copyVideo: true, copyAudio: true }),
}));
vi.mock("./Player", () => import("@/test/fakePlayer"));

// The player is a lazy chunk: loaded here, a test's wait covers rendering it, not loading it.
beforeAll(async () => {
  await import("./Player");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const shell = (clips: boolean): Record<string, Handler> => ({
  "GET /api/info": () =>
    Response.json({ name: "uroboros", version: "0.0.0", publicBaseUrl: null, clips }),
  "GET /api/me": () =>
    Response.json({
      id: "0190a3f2-7c1e-7000-8000-000000000001",
      displayName: "Alice",
      email: null,
      role: "member",
      method: "local",
      isBootstrap: false,
    }),
  "GET /api/me/push": () =>
    Response.json({ enabled: false, publicKey: null, devices: [], maxDevices: 10 }),
  [`GET /api/library/${ID}`]: () => Response.json(item),
});

function open(path: string, clips: boolean, routes: Record<string, Handler> = {}) {
  fakeApi({ ...shell(clips), ...routes });
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("a link to a video opened at a clip", () => {
  it("starts at the clip and has the player mark it, beside the Clip button", async () => {
    open(`/library/${ID}?t=62&end=90`, true);
    const player = await screen.findByTestId("player");
    expect(player).toHaveAttribute("data-start", "62");
    await waitFor(() => {
      expect(player).toHaveAttribute("data-range", "62-90");
    });
    expect(player).toHaveAttribute("data-clip", "on");
  });

  it("starts at t alone, with no clip and no Clip button, while clips are off", async () => {
    open(`/library/${ID}?t=62&end=90`, false);
    const player = await screen.findByTestId("player");
    expect(player).toHaveAttribute("data-start", "62");
    // The server's answer is in once the page knows the video; nothing waits for clips after it.
    await screen.findByRole("heading", { name: "Big Buck Bunny" });
    expect(player).toHaveAttribute("data-range", "");
    expect(player).toHaveAttribute("data-clip", "");
  });
});

describe("the Clip button beside Save and Share", () => {
  it("picks 30 s from where playback is, which Save then offers, and drops it again", async () => {
    open(`/library/${ID}`, true);
    const player = await screen.findByTestId("player");
    const clip = await screen.findByRole("button", { name: "Clip" });
    expect(clip).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(within(player).getByRole("button", { name: "play to 0:30" }));
    await userEvent.click(clip);
    expect(player).toHaveAttribute("data-clip-range", "30-60");
    expect(screen.getByRole("button", { name: "Clip" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByRole("button", { name: "This clip (0:30–1:00)" }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Clip" }));
    expect(player).toHaveAttribute("data-clip-range", "");
  });

  it("isn't there while clips are off", async () => {
    open(`/library/${ID}`, false);
    await screen.findByRole("heading", { name: "Big Buck Bunny" });
    // Save is the file itself here: no clip, and nothing skipped to cut.
    await screen.findByRole("link", { name: "Save" });
    expect(screen.queryByRole("button", { name: "Clip" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save clip" })).toBeNull();
  });
});

describe("Save clip", () => {
  const saved = {
    id: "0190a3f2-7c1e-7000-8000-0000000000d1",
    start: 30,
    end: 60,
    name: null,
    savedAt: "2026-11-28T00:00:00.000Z",
    entry: item,
  };

  it("keeps the picked clip in Clips, and says when that range is there already", async () => {
    const posted: unknown[] = [];
    open(`/library/${ID}`, true, {
      [`POST /api/library/${ID}/clips`]: (init) => {
        posted.push(JSON.parse(init?.body as string));
        const created = posted.length === 1;
        return Response.json({ clip: saved, created }, { status: created ? 201 : 200 });
      },
    });
    const player = await screen.findByTestId("player");
    const clip = await screen.findByRole("button", { name: "Clip" });
    // Nothing to save until a clip is picked.
    expect(screen.queryByRole("button", { name: "Save clip" })).toBeNull();
    await userEvent.click(within(player).getByRole("button", { name: "play to 0:30" }));
    await userEvent.click(clip);
    await userEvent.click(screen.getByRole("button", { name: "Save clip" }));
    expect(await screen.findByText("Saved to Clips.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save clip" }));
    expect(await screen.findByText("Already in Clips.")).toBeInTheDocument();
    expect(posted).toEqual([
      { start: 30, end: 60 },
      { start: 30, end: 60 },
    ]);
  });

  it("isn't offered on a video shared with you, which isn't yours to keep clips of", async () => {
    open(`/library/${ID}`, true, {
      [`GET /api/library/${ID}`]: () => Response.json({ ...item, sharedBy: "Bob" }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Clip" }));
    expect(screen.getByRole("button", { name: "Clip" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "Save clip" })).toBeNull();
  });
});

describe("a saved clip, played on its own", () => {
  const CLIP_ID = "0190a3f2-7c1e-7000-8000-0000000000d2";
  const beach = {
    id: CLIP_ID,
    start: 62,
    end: 90,
    name: "The beach",
    savedAt: "2026-11-28T00:00:00.000Z",
    entry: item,
  };
  const withClips = (clips: unknown[]) => ({
    "GET /api/library/clips": () => Response.json(clips),
  });

  it("shows the clip alone, says where it is in the video, and offers the full video in Clip's place", async () => {
    open(`/library/${ID}?clip=${CLIP_ID}`, true, withClips([beach]));
    const player = await screen.findByTestId("player");
    expect(player).toHaveAttribute("data-window", "62-90");
    expect(player).toHaveAttribute("data-start", "62");
    // Its own name over the picture; nothing to pick, and no band over a timeline that is the clip.
    expect(player).toHaveAttribute("data-title", "The beach");
    expect(player).toHaveAttribute("data-clip", "");
    expect(player).toHaveAttribute("data-range", "");
    expect(screen.getByText("Clip 1:02–1:30")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show full video" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clip" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save clip" })).toBeNull();
  });

  it("goes on to the whole video from the moment it was at", async () => {
    open(`/library/${ID}?clip=${CLIP_ID}`, true, withClips([beach]));
    const player = await screen.findByTestId("player");
    await userEvent.click(within(player).getByRole("button", { name: "play to 0:30" }));
    await userEvent.click(screen.getByRole("button", { name: "Show full video" }));
    await waitFor(() => {
      expect(screen.getByTestId("player")).toHaveAttribute("data-window", "");
    });
    expect(screen.getByTestId("player")).toHaveAttribute("data-start", "30");
    expect(screen.getByTestId("player")).toHaveAttribute("data-title", "Big Buck Bunny");
    expect(await screen.findByRole("button", { name: "Clip" })).toBeInTheDocument();
    expect(screen.queryByText("Clip 1:02–1:30")).toBeNull();
  });

  it("opens the whole video when the clip is no longer saved", async () => {
    open(`/library/${ID}?clip=${CLIP_ID}`, true, withClips([]));
    const player = await screen.findByTestId("player");
    expect(player).toHaveAttribute("data-window", "");
    expect(await screen.findByRole("button", { name: "Clip" })).toBeInTheDocument();
  });
});
