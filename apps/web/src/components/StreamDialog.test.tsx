import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createAppRouter } from "../router";
import { fakeApi, type Handler } from "../test/fakeApi";
import { streamView } from "../test/streams";

/** "Stream a link" (docs/streams.md): the Add menu's Stream, a link and a quality. */

vi.mock("@/stream/LivePlayer", () => ({ LivePlayer: () => <div data-testid="live-player" /> }));
vi.mock("@/stream/OnDemandPlayer", () => ({
  OnDemandPlayer: () => <div data-testid="on-demand-player" />,
}));

const VIEW = "0190a3f2-7c1e-7000-8000-0000000000d1";

function setup(routes: Record<string, Handler> = {}) {
  const calls = fakeApi({
    "GET /api/info": () =>
      Response.json({ name: "uroboros", version: "0.0.0", publicBaseUrl: null }),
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
    [`GET /api/streams/${VIEW}`]: () => Response.json(streamView({ id: VIEW })),
    ...routes,
  });
  const router = createAppRouter(createMemoryHistory({ initialEntries: ["/"] }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { calls, router };
}

async function openStream() {
  const [add] = await screen.findAllByRole("button", { name: "Add" });
  if (add === undefined) throw new Error("no Add button");
  await userEvent.click(add);
  await userEvent.click(await screen.findByRole("button", { name: "Stream" }));
  return screen.findByRole("dialog", { name: "Stream a link" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("StreamDialog", () => {
  it("streams the link at the quality picked, and opens its page", async () => {
    const { calls, router } = setup({
      "POST /api/streams": () => Response.json(streamView({ id: VIEW }), { status: 201 }),
    });
    await openStream();
    await userEvent.type(screen.getByRole("textbox", { name: "Link" }), "https://www.twitch.tv/x");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Quality" }), "720");
    await userEvent.click(screen.getByRole("button", { name: "Stream" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stream/${VIEW}`);
    });
    expect(calls.find((c) => c.method === "POST" && c.path === "/api/streams")?.body).toEqual({
      url: "https://www.twitch.tv/x",
      quality: "720",
      // jsdom can't say what it decodes: H.264 alone.
      videoCodecs: [],
    });
    expect(screen.queryByRole("dialog", { name: "Stream a link" })).not.toBeInTheDocument();
  });

  it("offers the best available first and picks it, then 1080p down to audio alone", async () => {
    setup();
    await openStream();
    const quality = screen.getByRole("combobox", { name: "Quality" });
    expect(quality).toHaveValue("best");
    expect([...quality.querySelectorAll("option")].map((o) => o.textContent)).toEqual([
      "Best available",
      "Best up to 1080p",
      "720p",
      "480p",
      "Audio only",
    ]);
  });

  it("adds https:// to a link typed without it", async () => {
    const { calls } = setup({
      "POST /api/streams": () => Response.json(streamView({ id: VIEW }), { status: 201 }),
    });
    await openStream();
    await userEvent.type(screen.getByRole("textbox", { name: "Link" }), "twitch.tv/x");
    await userEvent.click(screen.getByRole("button", { name: "Stream" }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === "POST" && c.path === "/api/streams")?.body).toEqual({
        url: "https://twitch.tv/x",
        quality: "best",
        videoCodecs: [],
      });
    });
  });

  it("asks for a web link before sending anything", async () => {
    const { calls } = setup();
    await openStream();
    await userEvent.type(screen.getByRole("textbox", { name: "Link" }), "not a link");
    await userEvent.click(screen.getByRole("button", { name: "Stream" }));
    expect(await screen.findByText("Paste a web link.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("says why the server refused, at the limit of streams at once", async () => {
    setup({
      "POST /api/streams": () =>
        Response.json(
          { code: "too_many_requests", message: "you can watch 3 streams at once" },
          { status: 429 },
        ),
    });
    await openStream();
    await userEvent.type(screen.getByRole("textbox", { name: "Link" }), "https://www.twitch.tv/x");
    await userEvent.click(screen.getByRole("button", { name: "Stream" }));
    expect(
      await screen.findByText("You're already watching 3 streams: close one to start another."),
    ).toBeInTheDocument();
  });
});
