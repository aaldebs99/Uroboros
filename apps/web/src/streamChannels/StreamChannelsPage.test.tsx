import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import { createAppRouter } from "@/router";
import { fakeApi, type Handler } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";
import { streamChannel, streamView } from "@/test/streams";

import { StreamChannelsPage } from "./StreamChannelsPage";

/** Streams: the live channels a person saved (docs/streams.md#channels). */

vi.mock("@/stream/LivePlayer", () => ({ LivePlayer: () => <div data-testid="live-player" /> }));

const ID = "0190a3f2-7c1e-7000-8000-0000000000e1";
const VIEW = "0190a3f2-7c1e-7000-8000-0000000000d1";
const live = streamChannel({
  id: "0190a3f2-7c1e-7000-8000-0000000000e2",
  name: "On air",
  live: { ...streamChannel().live, state: "live", title: "Playing now" },
});

afterEach(() => {
  vi.unstubAllGlobals();
  toast.dismiss();
});

async function openMenu(name: string, item: string) {
  await userEvent.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
  await userEvent.click(await screen.findByText(item));
}

describe("StreamChannelsPage", () => {
  it("asks for a first channel", async () => {
    fakeApi({ "GET /api/stream-channels": () => Response.json([]) });
    await renderInRouter(<StreamChannelsPage />);
    expect(await screen.findByText("No channels yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Add channel/ }).length).toBeGreaterThan(0);
  });

  it("lists each channel with what its last check saw, and a failing one's error", async () => {
    fakeApi({
      "GET /api/stream-channels": () =>
        Response.json([
          live,
          streamChannel(),
          streamChannel({
            id: "0190a3f2-7c1e-7000-8000-0000000000e3",
            name: "Broken",
            failures: 3,
            error: "This channel does not exist.",
          }),
        ]),
    });
    await renderInRouter(<StreamChannelsPage />);
    const onAir = (await screen.findByText("On air")).closest("li") as HTMLElement;
    expect(within(onAir).getByText("LIVE")).toBeInTheDocument();
    expect(within(onAir).getByText("Playing now")).toBeInTheDocument();
    expect(within(onAir).getByRole("link", { name: "On air" })).toHaveAttribute(
      "href",
      `/streams/${live.id}/watch`,
    );
    const offline = screen.getByText("Somebody").closest("li") as HTMLElement;
    expect(within(offline).getByText("Offline")).toBeInTheDocument();
    expect(within(offline).getByText(/Twitch · every 5 minutes · checked/)).toBeInTheDocument();
    const broken = screen.getByText("Broken").closest("li") as HTMLElement;
    expect(within(broken).getByText("Checks failing")).toBeInTheDocument();
    expect(within(broken).getByText("This channel does not exist.")).toBeInTheDocument();
  });

  it("shows tile placeholders until the list comes", async () => {
    let answer: (r: Response) => void = () => undefined;
    fakeApi({
      "GET /api/stream-channels": () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    await renderInRouter(<StreamChannelsPage />);
    expect(await screen.findByLabelText("Loading your channels")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    answer(Response.json([streamChannel()]));
    expect(await screen.findByText("Somebody")).toBeInTheDocument();
    expect(screen.queryByLabelText("Loading your channels")).not.toBeInTheDocument();
  });

  it("makes each a tile whose thumbnail is its initial and watches it", async () => {
    fakeApi({ "GET /api/stream-channels": () => Response.json([live]) });
    await renderInRouter(<StreamChannelsPage />);
    const tile = (await screen.findByText("On air")).closest("li") as HTMLElement;
    const thumbnail = tile.querySelector('a[aria-hidden="true"]');
    expect(thumbnail).toHaveAttribute("href", `/streams/${live.id}/watch`);
    expect(thumbnail).toHaveAttribute("tabindex", "-1");
    expect(thumbnail).toHaveTextContent(/^OLIVE$/);
  });

  it("shows a live channel's image as its thumbnail, and its initial if the image won't load", async () => {
    const image = `/api/stream-channels/${live.id}/thumbnail?v=1`;
    fakeApi({
      "GET /api/stream-channels": () =>
        Response.json([{ ...live, live: { ...live.live, thumbnailUrl: image } }]),
    });
    await renderInRouter(<StreamChannelsPage />);
    const tile = (await screen.findByText("On air")).closest("li") as HTMLElement;
    const thumbnail = tile.querySelector('a[aria-hidden="true"]') as HTMLElement;
    const img = thumbnail.querySelector("img") as HTMLImageElement;
    expect(img).toHaveAttribute("src", image);
    expect(thumbnail).toHaveTextContent(/^LIVE$/);
    fireEvent.error(img);
    expect(thumbnail.querySelector("img")).toBeNull();
    expect(thumbnail).toHaveTextContent(/^OLIVE$/);
  });

  it("asks for its never-checked channels to be checked as it opens", async () => {
    const calls = fakeApi({
      "GET /api/stream-channels": () => Response.json([streamChannel({ checkMinutes: null })]),
      "POST /api/stream-channels/refresh": () => new Response(null, { status: 202 }),
    });
    await renderInRouter(<StreamChannelsPage />);
    await waitFor(() => {
      expect(
        calls.some((c) => c.method === "POST" && c.path === "/api/stream-channels/refresh"),
      ).toBe(true);
    });
  });

  it("checks one now from its menu", async () => {
    const calls = fakeApi({
      "GET /api/stream-channels": () => Response.json([streamChannel()]),
      [`POST /api/stream-channels/${ID}/check`]: () => new Response(null, { status: 202 }),
    });
    await renderInRouter(<StreamChannelsPage />);
    await openMenu("Somebody", "Check now");
    await waitFor(() => {
      expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/check"))).toBe(true);
    });
  });

  it("downloads a live channel's VOD from its menu, and offers it only while it's live", async () => {
    const calls = fakeApi({
      "GET /api/stream-channels": () => Response.json([live, streamChannel()]),
      "POST /api/downloads": () =>
        Response.json(
          {
            id: "0190a3f2-7c1e-7000-8000-0000000000f1",
            url: live.liveUrl,
            profileId: "0190a3f2-7c1e-7000-8000-0000000000a1",
            state: "waiting",
            kind: "video",
            title: "Playing now",
            groups: [],
            errorKind: null,
            errorMessage: null,
            stderrTail: [],
            retryAt: null,
            selected: null,
            site: null,
            withCookies: false,
            createdAt: "2026-12-12T18:00:00.000Z",
          },
          { status: 202 },
        ),
    });
    await renderInRouter(
      <>
        <StreamChannelsPage />
        <Toaster />
      </>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Somebody" }));
    expect(screen.queryByText("Download VOD")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await openMenu("On air", "Download VOD");
    await waitFor(() => {
      const posted = calls.find((c) => c.method === "POST" && c.path === "/api/downloads");
      expect(posted?.body).toEqual({ url: live.liveUrl });
    });
    expect(await screen.findByText("Waiting for the broadcast to end")).toBeInTheDocument();
  });

  it("grays out Download VOD only on the channel whose VOD is being asked for", async () => {
    const other = streamChannel({
      id: "0190a3f2-7c1e-7000-8000-0000000000e3",
      name: "Also on",
      liveUrl: "https://www.twitch.tv/alsoon",
      live: { ...streamChannel().live, state: "live", title: "Playing too" },
    });
    fakeApi({
      "GET /api/stream-channels": () => Response.json([live, other]),
      // Never answered while the test looks.
      "POST /api/downloads": () => new Promise<Response>(() => undefined),
    });
    await renderInRouter(<StreamChannelsPage />);
    await openMenu("On air", "Download VOD");
    await userEvent.click(await screen.findByRole("button", { name: "Actions for On air" }));
    expect(screen.getByRole("button", { name: "Download VOD" })).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Also on" }));
    expect(screen.getByRole("button", { name: "Download VOD" })).toBeEnabled();
  });

  it("says why it can't download a channel's VOD", async () => {
    fakeApi({
      "GET /api/stream-channels": () => Response.json([live]),
      // Its link failed as it was pasted.
      "POST /api/downloads": () =>
        Response.json(
          {
            id: "0190a3f2-7c1e-7000-8000-0000000000f1",
            url: live.liveUrl,
            profileId: "0190a3f2-7c1e-7000-8000-0000000000a1",
            state: "failed",
            kind: null,
            title: null,
            groups: [],
            errorKind: null,
            errorMessage: "The broadcast left no VOD",
            stderrTail: [],
            retryAt: null,
            selected: null,
            site: null,
            withCookies: false,
            createdAt: "2026-12-12T18:00:00.000Z",
          },
          { status: 202 },
        ),
    });
    await renderInRouter(
      <>
        <StreamChannelsPage />
        <Toaster />
      </>,
    );
    await openMenu("On air", "Download VOD");
    expect(await screen.findByText("The broadcast left no VOD")).toBeInTheDocument();
  });

  it("changes one's name, rate and place in the Library in Edit, and has no quality to pick", async () => {
    const calls = fakeApi({
      "GET /api/stream-channels": () => Response.json([streamChannel()]),
      [`PATCH /api/stream-channels/${ID}`]: () => Response.json(streamChannel({ name: "Renamed" })),
    });
    await renderInRouter(<StreamChannelsPage />);
    await openMenu("Somebody", "Edit");
    const dialog = await screen.findByRole("dialog", { name: "Edit Somebody" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Renamed");
    expect(within(dialog).queryByRole("combobox", { name: "Quality" })).not.toBeInTheDocument();
    await userEvent.selectOptions(
      within(dialog).getByRole("combobox", { name: "Check if it's live" }),
      "Every hour",
    );
    const inLibrary = within(dialog).getByRole("checkbox", {
      name: "Show in Library while it's live",
    });
    expect(inLibrary).toBeChecked();
    await userEvent.click(inLibrary);
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({
        name: "Renamed",
        checkMinutes: 60,
        notify: true,
        showInLibrary: false,
      });
    });
    expect(screen.queryByRole("dialog", { name: "Edit Somebody" })).not.toBeInTheDocument();
  });

  it("removes one after asking", async () => {
    const calls = fakeApi({
      "GET /api/stream-channels": () => Response.json([streamChannel()]),
      [`DELETE /api/stream-channels/${ID}`]: () => new Response(null, { status: 204 }),
    });
    await renderInRouter(<StreamChannelsPage />);
    await openMenu("Somebody", "Remove");
    expect(await screen.findByText("Remove Somebody?")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === "DELETE")).toBe(true);
    });
  });
});

/** The whole app at `path`. */
function app(path: string, routes: Record<string, Handler>) {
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
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { calls, router };
}

describe("watching a saved channel", () => {
  it("starts it once, at the best available, and puts the stream's page in its place", async () => {
    const { calls, router } = app(`/streams/${ID}/watch`, {
      "GET /api/stream-channels": () => Response.json([streamChannel()]),
      [`POST /api/stream-channels/${ID}/watch`]: () =>
        Response.json(streamView({ id: VIEW }), { status: 201 }),
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stream/${VIEW}`);
    });
    expect(calls.filter((c) => c.method === "POST")).toEqual([
      expect.objectContaining({ body: { videoCodecs: [] } }),
    ]);
    expect(router.history.length).toBe(1);
  });

  it("says a channel no longer saved is gone", async () => {
    app(`/streams/${ID}/watch`, { "GET /api/stream-channels": () => Response.json([]) });
    expect(await screen.findByText("This channel is gone")).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByRole("link", { name: "Streams" })).toHaveAttribute(
      "href",
      "/streams",
    );
  });

  it("says why it couldn't start, at the limit of streams at once", async () => {
    app(`/streams/${ID}/watch`, {
      "GET /api/stream-channels": () => Response.json([streamChannel()]),
      [`POST /api/stream-channels/${ID}/watch`]: () =>
        Response.json(
          { code: "too_many_requests", message: "you can watch 3 streams at once" },
          { status: 429 },
        ),
    });
    expect(
      await screen.findByText("You're already watching 3 streams: close one to start another."),
    ).toBeInTheDocument();
  });
});
