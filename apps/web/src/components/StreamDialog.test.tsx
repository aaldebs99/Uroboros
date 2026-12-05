import type { StreamCheck } from "@uroboros/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createAppRouter } from "../router";
import { fakeApi, type Handler } from "../test/fakeApi";
import { CHECK_ID, streamChannel, streamCheck, streamView } from "../test/streams";

/**
 * "Stream a link" (docs/streams.md#checking-a-link): the Add menu's Stream, a link checked first,
 * then watched, its channel saved, or what else it can be.
 */

vi.mock("@/stream/LivePlayer", () => ({ LivePlayer: () => <div data-testid="live-player" /> }));
vi.mock("@/stream/OnDemandPlayer", () => ({
  OnDemandPlayer: () => <div data-testid="on-demand-player" />,
}));

const VIEW = "0190a3f2-7c1e-7000-8000-0000000000d1";
const CHANNEL = { name: "Somebody", site: "twitch", savedId: null };

/** The Stream dialog, its link's check answering `found` once asked about. */
function setup(found: Partial<StreamCheck> | null, routes: Record<string, Handler> = {}) {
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
    "POST /api/stream-checks": () => Response.json(streamCheck(), { status: 201 }),
    [`GET /api/stream-checks/${CHECK_ID}`]: () => Response.json(streamCheck(found ?? {})),
    [`POST /api/stream-checks/${CHECK_ID}/watch`]: () =>
      Response.json(streamView({ id: VIEW }), { status: 201 }),
    [`GET /api/streams/${VIEW}`]: () => Response.json(streamView({ id: VIEW })),
    "POST /api/stream-channels": () => Response.json(streamChannel(), { status: 201 }),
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

/** Pastes `url` and asks for it. */
async function paste(url = "https://www.twitch.tv/somebody") {
  const dialog = await openStream();
  await userEvent.type(within(dialog).getByRole("textbox", { name: "Link" }), url);
  await userEvent.click(within(dialog).getByRole("button", { name: "Stream" }));
  return dialog;
}

const sent = (calls: ReturnType<typeof setup>["calls"], method: string, path: string) =>
  calls.find((c) => c.method === method && c.path === path)?.body;

afterEach(() => {
  vi.unstubAllGlobals();
  toast.dismiss();
});

describe("StreamDialog", () => {
  it("checks the link, then just watches a live stream", async () => {
    const { calls, router } = setup({ outcome: "live", channel: CHANNEL, title: "On air" });
    const dialog = await paste("https://www.twitch.tv/somebody");
    expect(sent(calls, "POST", "/api/stream-checks")).toEqual({
      url: "https://www.twitch.tv/somebody",
      // jsdom can't say what it decodes: H.264 alone.
      videoCodecs: [],
    });
    expect(await within(dialog).findByText("LIVE")).toBeInTheDocument();
    expect(within(dialog).getByText("On air")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Just watch" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stream/${VIEW}`);
    });
    expect(calls.some((c) => c.method === "POST" && c.path === "/api/stream-channels")).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Stream a link" })).not.toBeInTheDocument();
  });

  it("saves a live stream's channel under the name and rate given, then watches it", async () => {
    const { calls, router } = setup({ outcome: "live", channel: CHANNEL });
    const dialog = await paste();
    const name = await within(dialog).findByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Somebody");
    await userEvent.clear(name);
    await userEvent.type(name, "My favorite");
    await userEvent.selectOptions(
      within(dialog).getByRole("combobox", { name: "Check if it's live" }),
      "Every 10 minutes",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Save and watch" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stream/${VIEW}`);
    });
    expect(sent(calls, "POST", "/api/stream-channels")).toEqual({
      checkId: CHECK_ID,
      name: "My favorite",
      checkMinutes: 10,
      notify: true,
    });
  });

  it("saves a channel that isn't live right now, never notifying one never checked", async () => {
    const { calls } = setup({ outcome: "offline", channel: CHANNEL });
    const dialog = await paste();
    expect(await within(dialog).findByText("Somebody isn't live right now.")).toBeInTheDocument();
    await userEvent.selectOptions(
      within(dialog).getByRole("combobox", { name: "Check if it's live" }),
      "When I look",
    );
    expect(
      within(dialog).getByRole("checkbox", { name: "Notify me when it goes live" }),
    ).toBeDisabled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save channel" }));
    expect(await screen.findByText("Saved to Streams")).toBeInTheDocument();
    expect(sent(calls, "POST", "/api/stream-channels")).toEqual({
      checkId: CHECK_ID,
      name: "Somebody",
      checkMinutes: null,
      notify: true,
    });
    expect(screen.queryByRole("dialog", { name: "Stream a link" })).not.toBeInTheDocument();
  });

  it("watches a channel saved already", async () => {
    const { router } = setup({
      outcome: "live",
      channel: { ...CHANNEL, savedId: "0190a3f2-7c1e-7000-8000-0000000000e1" },
    });
    const dialog = await paste();
    expect(await within(dialog).findByText("It's in your Streams.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Watch" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stream/${VIEW}`);
    });
  });

  it("offers a video's download, its stream on demand, and its channel", async () => {
    const { calls, router } = setup({
      outcome: "on_demand",
      url: "https://www.youtube.com/watch?v=x",
      channel: { name: "Blender", site: "youtube", savedId: null },
    });
    const dialog = await paste("https://www.youtube.com/watch?v=x");
    expect(
      await within(dialog).findByRole("button", { name: "Save Blender to Streams" }),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Download" }));
    await waitFor(() => {
      expect(sent(calls, "POST", "/api/downloads")).toEqual({
        url: "https://www.youtube.com/watch?v=x",
      });
    });
    await userEvent.click(within(dialog).getByRole("button", { name: "Stream it" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stream/${VIEW}`);
    });
  });

  it("says why a link can't be streamed, and takes another", async () => {
    setup({
      outcome: "failed",
      error: { kind: "private", message: "This video is private.", stderrTail: [] },
    });
    const dialog = await paste();
    expect(await within(dialog).findByText("This video is private.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Try another link" }));
    expect(within(dialog).getByRole("textbox", { name: "Link" })).toBeInTheDocument();
  });

  it("asks for a link alone: a stream starts at the best available, switched in its player", async () => {
    setup(null);
    const dialog = await openStream();
    expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("adds https:// to a link typed without it, and asks for a web link before sending", async () => {
    const { calls } = setup(null);
    const dialog = await openStream();
    const link = within(dialog).getByRole("textbox", { name: "Link" });
    await userEvent.type(link, "not a link");
    await userEvent.click(within(dialog).getByRole("button", { name: "Stream" }));
    expect(await within(dialog).findByText("Paste a web link.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST" && c.path === "/api/stream-checks")).toBe(false);
    await userEvent.clear(link);
    await userEvent.type(link, "twitch.tv/x");
    await userEvent.click(within(dialog).getByRole("button", { name: "Stream" }));
    await waitFor(() => {
      expect(sent(calls, "POST", "/api/stream-checks")).toEqual({
        url: "https://twitch.tv/x",
        videoCodecs: [],
      });
    });
  });

  it("watches without saving again when Save and watch is tried again after a failed watch", async () => {
    let watches = 0;
    const { calls, router } = setup(
      { outcome: "live", channel: CHANNEL },
      {
        [`POST /api/stream-checks/${CHECK_ID}/watch`]: () =>
          ++watches === 1
            ? Response.json(
                { code: "too_many_requests", message: "you can watch 3 streams at once" },
                { status: 429 },
              )
            : Response.json(streamView({ id: VIEW }), { status: 201 }),
      },
    );
    const dialog = await paste();
    await userEvent.click(await within(dialog).findByRole("button", { name: "Save and watch" }));
    expect(
      await within(dialog).findByText(
        "You're already watching 3 streams: close one to start another.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save and watch" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stream/${VIEW}`);
    });
    const posted = (path: string) => calls.filter((c) => c.method === "POST" && c.path === path);
    expect(posted("/api/stream-channels")).toHaveLength(1);
    expect(posted(`/api/stream-checks/${CHECK_ID}/watch`)).toHaveLength(2);
  });

  it("says so at the limit of streams at once, as the server sets it", async () => {
    setup(
      { outcome: "live", channel: CHANNEL },
      {
        "GET /api/info": () =>
          Response.json({
            name: "uroboros",
            version: "t",
            publicBaseUrl: null,
            maxStreamsPerUser: 5,
          }),
        [`POST /api/stream-checks/${CHECK_ID}/watch`]: () =>
          Response.json(
            { code: "too_many_requests", message: "you can watch 5 streams at once" },
            { status: 429 },
          ),
      },
    );
    const dialog = await paste();
    await userEvent.click(await within(dialog).findByRole("button", { name: "Just watch" }));
    expect(
      await within(dialog).findByText(
        "You're already watching 5 streams: close one to start another.",
      ),
    ).toBeInTheDocument();
  });
});
