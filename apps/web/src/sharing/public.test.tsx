import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { createAppRouter } from "../router";
import { fakeApi } from "../test/fakeApi";

const playable = vi.hoisted(() => ({ original: true }));
vi.mock("../library/playable", () => ({
  canPlayOriginal: () => playable.original,
  hasNativeHls: () => false,
  capabilities: () => ({ copyVideo: false, copyAudio: true }),
}));
vi.mock("../library/Player", () => ({
  Player: (props: { src: string; onEnded: () => void }) => (
    <div>
      <div data-testid="player" data-src={props.src} />
      <button type="button" onClick={props.onEnded}>
        end the video
      </button>
    </div>
  ),
}));

const CODE = "AbCdEfGhIjKlMnOpQrStUv";
const id = (n: number) => `0190a3f2-7c1e-7000-8000-${String(n).padStart(12, "0")}`;
const base = (n: number) => `/api/public/s/${CODE}/items/${id(n)}`;
const listItem = (n: number) => ({
  id: id(n),
  title: `Film ${String(n)}`,
  channel: "Blender",
  duration: 60,
  uploadDate: null,
  thumbnailUrl: null,
});
const item = (n: number, fileUrl: string | null = null) => ({
  ...listItem(n),
  description: "An open movie.",
  chapters: [],
  sponsorSegments: [],
  sponsorHighlight: null,
  subtitles: [],
  streamUrl: `${base(n)}/stream`,
  fileUrl,
  container: "webm",
  videoCodec: "vp9",
  audioCodec: "opus",
  playbackUrl: `${base(n)}/playback`,
  videoCodecs: null,
  audioCodecs: null,
  width: null,
  height: null,
  qualities: [],
});

/** The whole app at `/s/<code>`, signed out: `/api/me` is 401. */
async function openLink() {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [`/s/${CODE}`] }));
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await router.load();
}

const signedOut = {
  "GET /api/me": () => Response.json({ code: "unauthorized", message: "sign in" }, { status: 401 }),
  "GET /api/auth/methods": () => Response.json({ local: true, oidc: null }),
};

afterEach(() => {
  playable.original = true;
  vi.unstubAllGlobals();
});

// The player is a lazy chunk: loaded here, a test's wait covers rendering it, not loading it.
beforeAll(async () => {
  await import("../library/Player");
});

describe("a public link", () => {
  it("plays the video signed out, with no sign-in page", async () => {
    fakeApi({
      ...signedOut,
      [`GET /api/public/s/${CODE}`]: () =>
        Response.json({
          kind: "entry",
          title: "Film 1",
          description: null,
          allowDownload: false,
          items: [listItem(1)],
        }),
      [`GET ${base(1)}`]: () => Response.json(item(1)),
    });
    await openLink();
    expect(await screen.findByRole("heading", { name: "Film 1" })).toBeInTheDocument();
    expect(await screen.findByTestId("player")).toHaveAttribute("data-src", `${base(1)}/stream`);
    expect(screen.queryByRole("button", { name: /Sign in/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Download/ })).not.toBeInTheDocument();
  });

  it("offers Download only when the link allows it", async () => {
    fakeApi({
      ...signedOut,
      [`GET /api/public/s/${CODE}`]: () =>
        Response.json({
          kind: "entry",
          title: "Film 1",
          description: null,
          allowDownload: true,
          items: [listItem(1)],
        }),
      [`GET ${base(1)}`]: () => Response.json(item(1, `${base(1)}/file`)),
    });
    await openLink();
    expect(await screen.findByRole("link", { name: /Download/ })).toHaveAttribute(
      "href",
      `${base(1)}/file`,
    );
  });

  it("plays a playlist's next video when one ends", async () => {
    const calls = fakeApi({
      ...signedOut,
      [`GET /api/public/s/${CODE}`]: () =>
        Response.json({
          kind: "playlist",
          title: "Two films",
          description: null,
          allowDownload: false,
          items: [listItem(1), listItem(2)],
        }),
      [`GET ${base(1)}`]: () => Response.json(item(1)),
      [`GET ${base(2)}`]: () => Response.json(item(2)),
    });
    await openLink();
    expect(await screen.findByText("Two films")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Film 2/ })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "end the video" }));
    await waitFor(() => {
      expect(calls.some((c) => c.path === base(2))).toBe(true);
    });
    expect(await screen.findByRole("heading", { name: "Film 2" })).toBeInTheDocument();
  });

  it("labels a video SponsorBlock labels as a whole, in the list and by its title, in SponsorBlock's colors", async () => {
    const labeled = { ...listItem(2), sponsorLabel: "sponsor" };
    const calls = fakeApi({
      ...signedOut,
      [`GET /api/public/s/${CODE}`]: () =>
        Response.json({
          kind: "playlist",
          title: "Two films",
          description: null,
          allowDownload: false,
          items: [listItem(1), labeled],
        }),
      [`GET ${base(1)}`]: () => Response.json(item(1)),
      [`GET ${base(2)}`]: () => Response.json({ ...item(2), sponsorLabel: "sponsor" }),
    });
    await openLink();
    const film2 = await screen.findByRole("button", { name: /Film 2/ });
    // In the list, the icon alone: the row's thumbnail is small.
    expect(film2.querySelector('[data-sponsor-label="sponsor"]')).toHaveStyle({
      backgroundColor: "#00d400",
    });
    expect(
      screen.getByRole("button", { name: /Film 1/ }).querySelector("[data-sponsor-label]"),
    ).toBeNull();
    await userEvent.click(film2);
    const heading = await screen.findByRole("heading", { name: "Film 2" });
    expect(
      heading.parentElement?.querySelector('[data-sponsor-label="sponsor"]'),
    ).toHaveTextContent("Sponsor");
    // A stranger's page has no colors of its own to ask for.
    expect(calls.some((c) => c.path === "/api/me/preferences")).toBe(false);
  });

  it("a link turned off while watching shows the dead-link page", async () => {
    fakeApi({
      ...signedOut,
      [`GET /api/public/s/${CODE}`]: () =>
        Response.json({
          kind: "playlist",
          title: "Two films",
          description: null,
          allowDownload: false,
          items: [listItem(1), listItem(2)],
        }),
      [`GET ${base(1)}`]: () => Response.json(item(1)),
    });
    await openLink();
    await userEvent.click(await screen.findByRole("button", { name: /Film 2/ }));
    expect(await screen.findByText("This link doesn't work any more")).toBeInTheDocument();
  });

  it("an empty playlist link says so", async () => {
    fakeApi({
      ...signedOut,
      [`GET /api/public/s/${CODE}`]: () =>
        Response.json({
          kind: "playlist",
          title: "Empty",
          description: null,
          allowDownload: false,
          items: [],
        }),
    });
    await openLink();
    expect(await screen.findByText("Nothing in this playlist yet")).toBeInTheDocument();
  });

  it("says a dead link doesn't work", async () => {
    fakeApi(signedOut);
    await openLink();
    expect(await screen.findByText("This link doesn't work any more")).toBeInTheDocument();
  });

  it("starts a playback session through the link when the browser can't play the file", async () => {
    playable.original = false;
    const calls = fakeApi({
      ...signedOut,
      [`GET /api/public/s/${CODE}`]: () =>
        Response.json({
          kind: "entry",
          title: "Film 1",
          description: null,
          allowDownload: false,
          items: [listItem(1)],
        }),
      [`GET ${base(1)}`]: () => Response.json(item(1)),
      [`POST ${base(1)}/playback`]: () =>
        Response.json(
          {
            id: "0190a3f2-7c1e-7000-8000-00000000005e",
            state: "running",
            mode: "encode",
            quality: "original",
            encoder: "libx264",
            width: 1280,
            height: 720,
            bitrate: null,
            reason: "video_unsupported",
            url: `${base(1)}/playback/sessions/0190a3f2-7c1e-7000-8000-00000000005e`,
            masterUrl: `${base(1)}/playback/sessions/0190a3f2-7c1e-7000-8000-00000000005e/master.m3u8`,
            error: null,
          },
          { status: 201 },
        ),
    });
    await openLink();
    await waitFor(() => {
      expect(
        calls.find((c) => c.method === "POST" && c.path === `${base(1)}/playback`)?.body,
      ).toEqual({ quality: "original", start: 0, copyVideo: false, copyAudio: true });
    });
  });
});
