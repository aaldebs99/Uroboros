import type { StreamView } from "@uroboros/contract";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { itemFixture } from "../test/libraryItem";
import { ID, NEXT, setup } from "../test/streamPage";
import { streamView } from "../test/streams";

/** A stream's page (docs/streams.md): its state, its player, and leaving it. */

vi.mock("./LivePlayer", () => ({
  LivePlayer: (p: { view: StreamView }) => (
    <div data-testid="live-player" data-src={p.view.masterUrl} />
  ),
}));
vi.mock("./OnDemandPlayer", () => ({
  OnDemandPlayer: (p: {
    view: StreamView;
    onJump: (at: number) => void;
    stats: { on: boolean; set: (on: boolean) => void };
  }) => (
    <div
      data-testid="on-demand-player"
      data-period={String(p.view.period?.n)}
      data-stats={p.stats.on ? "on" : "off"}
    >
      <button
        type="button"
        onClick={() => {
          p.onJump(1800);
        }}
      >
        Jump to 30:00
      </button>
      <button
        type="button"
        onClick={() => {
          p.stats.set(!p.stats.on);
        }}
      >
        Stats
      </button>
    </div>
  ),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  // Sonner replays toasts still showing to the next test's Toaster.
  toast.dismiss();
});

const onDemand = (n: number, startS: number) =>
  streamView({
    mode: "on_demand",
    duration: 3600,
    period: { n, startS, fromS: startS },
    pulled: { startS, endS: startS + 30 },
  });

describe("StreamPage", () => {
  it("says it is checking the link while the probe runs, where the player will be", async () => {
    setup(streamView({ state: "probing", mode: null, title: null, masterUrl: null, pulled: null }));
    const text = await screen.findByText("Checking the link…");
    // The watch page's placeholder: edge to edge on phones, its corners from md up.
    expect(text.closest("[aria-busy='true']")).toHaveClass(
      "max-md:-mx-4",
      "md:rounded-[0.75rem]",
      "aspect-video",
    );
  });

  it("says it is starting until the first part is there", async () => {
    setup(streamView({ state: "starting", masterUrl: null, pulled: null }));
    expect(await screen.findByText("Starting the stream…")).toBeInTheDocument();
  });

  it("shows when a scheduled stream starts, and that it starts by itself", async () => {
    setup(
      streamView({
        state: "upcoming",
        mode: null,
        releaseAt: "2026-12-01T18:05:00.000Z",
        masterUrl: null,
        pulled: null,
      }),
    );
    expect(await screen.findByText("Upcoming")).toBeInTheDocument();
    expect(screen.getByText(/^Starts /)).toBeInTheDocument();
    expect(screen.getByText("It starts by itself while this page is open.")).toBeInTheDocument();
  });

  it("plays a live stream with the live player, its title and a LIVE badge", async () => {
    setup(streamView());
    const player = await screen.findByTestId("live-player");
    expect(player).toHaveAttribute("data-src", `/api/streams/${ID}/master.m3u8`);
    expect(screen.getByRole("heading", { name: "Somebody's stream" })).toBeInTheDocument();
    expect(screen.getByText("LIVE")).toBeInTheDocument();
  });

  it("fills the page's width rather than a centered column", async () => {
    setup(streamView());
    const heading = await screen.findByRole("heading", { name: "Somebody's stream" });
    expect(heading.closest(".mx-auto")).toBeNull();
  });

  it("lays out like a watch page: its player 65% of it, the library's videos beside", async () => {
    setup(streamView(), {
      "GET /api/library": () => Response.json({ entries: [itemFixture], nextCursor: null }),
    });
    const player = await screen.findByTestId("live-player");
    expect(player.closest("article")?.parentElement).toHaveClass(
      "@6xl:grid-cols-[minmax(0,13fr)_minmax(18rem,7fr)]",
    );
    // Edge to edge on phones, as a video's player.
    expect(player.parentElement).toHaveClass("max-md:-mx-4");
    const aside = screen.getByRole("complementary", { name: "Suggestions" });
    expect(
      await within(aside).findByRole("link", { name: new RegExp(itemFixture.title) }),
    ).toBeInTheDocument();
  });

  it("says a live stream ended, its replay still playing", async () => {
    setup(streamView({ state: "ended" }));
    expect(await screen.findByTestId("live-player")).toBeInTheDocument();
    expect(screen.getByText("Ended")).toBeInTheDocument();
  });

  it("downloads a live broadcast's VOD, from its start, into the library", async () => {
    const view = streamView();
    // The server says the person's download is under way once they asked.
    let asked = false;
    const { calls } = setup(view, {
      [`GET /api/streams/${ID}`]: () =>
        Response.json(asked ? { ...view, vod: "downloading" } : view),
      "POST /api/downloads": () => {
        asked = true;
        return Response.json(
          {
            id: "0190a3f2-7c1e-7000-8000-0000000000e1",
            url: view.url,
            profileId: "0190a3f2-7c1e-7000-8000-0000000000a1",
            state: "probing",
            kind: null,
            title: null,
            groups: [],
            errorKind: null,
            errorMessage: null,
            stderrTail: [],
            retryAt: null,
            selected: null,
            site: null,
            withCookies: false,
            createdAt: "2026-12-09T06:00:00.000Z",
          },
          { status: 201 },
        );
      },
    });
    const button = await screen.findByRole("button", { name: "Download VOD" });
    // An icon, as a watch page's actions are, its name in a tooltip.
    expect(button).toHaveTextContent("");
    await userEvent.hover(button);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Download VOD");
    // On the right of the channel's row, where a watch page has its actions: the channel grows.
    const channel = screen.getByText("somebody");
    expect(channel).toHaveClass("grow");
    expect(channel.parentElement).toContainElement(button);
    await userEvent.unhover(button);
    expect(channel.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(button);
    await waitFor(() => {
      const posted = calls.find((c) => c.method === "POST" && c.path === "/api/downloads");
      expect(posted?.body).toEqual({ url: view.url });
    });
    // Grayed out at once, saying why, rather than at the view's next poll.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Download VOD" })).toBeDisabled();
    });
    expect(screen.getByRole("button", { name: "Download VOD" })).toHaveAccessibleDescription(
      "Already downloading this broadcast's VOD",
    );
  });

  it("grays out Download VOD while the broadcast's VOD is downloading, saying why", async () => {
    setup(streamView({ vod: "downloading" }));
    const button = await screen.findByRole("button", { name: "Download VOD" });
    expect(button).toBeDisabled();
    // A disabled button takes no pointer: its wrapper holds the tooltip.
    await userEvent.hover(button.parentElement ?? button);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Already downloading this broadcast's VOD",
    );
  });

  it("says when the VOD waits for the broadcast to end", async () => {
    setup(streamView({ vod: "waiting" }));
    const button = await screen.findByRole("button", { name: "Download VOD" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(
      "Waiting for the broadcast to end to download its VOD",
    );
  });

  it("offers Download VOD only while a live broadcast is on", async () => {
    setup(streamView({ state: "ended" }));
    expect(await screen.findByTestId("live-player")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download VOD" })).toBeNull();
  });

  it("plays a video on demand with the on-demand player", async () => {
    setup(
      streamView({
        mode: "on_demand",
        duration: 3600,
        period: { n: 2, startS: 1798, fromS: 1798 },
        pulled: { startS: 1798, endS: 1830 },
      }),
    );
    expect(await screen.findByTestId("on-demand-player")).toHaveAttribute("data-period", "2");
    expect(screen.queryByText("LIVE")).not.toBeInTheDocument();
  });

  it("looks again within seconds of a jump, playing the new period once it is there", async () => {
    let jumped = false;
    const { calls } = setup(null, {
      [`GET /api/streams/${ID}`]: () => Response.json(jumped ? onDemand(1, 1798) : onDemand(0, 0)),
      [`POST /api/streams/${ID}/jump`]: () => {
        jumped = true;
        // The jump's period takes over only once its first part is stored.
        return Response.json(onDemand(0, 0));
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Jump to 30:00" }));
    expect(await screen.findByText("Jumping to 30:00…")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ at: 1800 });
    await waitFor(
      () => {
        expect(screen.getByTestId("on-demand-player")).toHaveAttribute("data-period", "1");
      },
      { timeout: 3000 },
    );
    expect(screen.queryByText("Jumping to 30:00…")).not.toBeInTheDocument();
  });

  it("says why a jump failed, and stops saying it is jumping", async () => {
    setup(onDemand(0, 0), {
      [`POST /api/streams/${ID}/jump`]: () =>
        Response.json(
          { code: "conflict", message: "This stream can't jump right now." },
          { status: 409 },
        ),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Jump to 30:00" }));
    expect(await screen.findByText("This stream can't jump right now.")).toBeInTheDocument();
    expect(screen.queryByText("Jumping to 30:00…")).not.toBeInTheDocument();
  });

  it("says why a stream failed, and tries again with a new stream", async () => {
    const { calls, router } = setup(
      streamView({
        state: "failed",
        mode: null,
        quality: "720",
        masterUrl: null,
        pulled: null,
        error: {
          kind: "not_a_stream",
          message: "This channel isn't live right now.",
          stderrTail: [],
        },
      }),
      {
        "POST /api/streams": () => Response.json(streamView({ id: NEXT }), { status: 201 }),
        [`GET /api/streams/${NEXT}`]: () => Response.json(streamView({ id: NEXT })),
      },
    );
    expect(await screen.findByText("This channel isn't live right now.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stream/${NEXT}`);
    });
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      url: "https://www.twitch.tv/somebody",
      videoCodecs: [],
    });
  });

  it("offers to start an AV1 stream again for a browser that can't play it smoothly", async () => {
    // Started where AV1 plays, opened here: jsdom can't say it decodes AV1.
    const { calls, router } = setup(
      { ...onDemand(0, 0), video: { codec: "av1", height: 2160 } },
      {
        "POST /api/streams": () => Response.json(streamView({ id: NEXT }), { status: 201 }),
        [`GET /api/streams/${NEXT}`]: () => Response.json(streamView({ id: NEXT })),
      },
    );
    expect(
      await screen.findByText("This stream is AV1, which this browser can't play smoothly."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("on-demand-player")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start again for this browser" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stream/${NEXT}`);
    });
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      url: "https://www.twitch.tv/somebody",
      videoCodecs: [],
    });
  });

  it("plays a VP9 stream in a browser that decodes it smoothly", async () => {
    Object.defineProperty(navigator, "mediaCapabilities", {
      value: { decodingInfo: () => Promise.resolve({ supported: true, smooth: true }) },
      configurable: true,
    });
    try {
      setup({ ...onDemand(0, 0), video: { codec: "vp9", height: 2160 } });
      expect(await screen.findByTestId("on-demand-player")).toBeInTheDocument();
      expect(screen.queryByText(/which this browser can't play/)).not.toBeInTheDocument();
    } finally {
      Reflect.deleteProperty(navigator, "mediaCapabilities");
    }
  });

  it("offers to start a stopped stream again", async () => {
    setup(streamView({ state: "stopped", masterUrl: null, pulled: null }));
    expect(await screen.findByText("This stream stopped")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start it again" })).toBeInTheDocument();
  });

  it("says a stream is gone, under a back link to the Library", async () => {
    setup(null);
    expect(await screen.findByText("This stream is gone")).toBeInTheDocument();
    const page = within(screen.getByRole("main"));
    expect(page.getByRole("link", { name: "Library" })).toHaveAttribute("href", "/");
  });

  it("keeps its player through polls that fail, and asks again", async () => {
    // A switch waiting on its new pull, so the page asks four times a second.
    let asked = 0;
    setup(null, {
      [`GET /api/streams/${ID}`]: () => {
        asked += 1;
        if (asked === 2 || asked === 3) {
          return Response.json({ code: "unavailable", message: "starting" }, { status: 503 });
        }
        return Response.json(
          streamView({ switching: "720", title: asked === 1 ? "Before" : "After" }),
        );
      },
    });
    const player = await screen.findByTestId("live-player");
    expect(await screen.findByRole("heading", { name: "After" }, { timeout: 3000 })).toBeVisible();
    // The same player all along: never swapped for an error and back (fullscreen would go).
    expect(screen.getByTestId("live-player")).toBe(player);
  });

  it("ends once a poll says the stream is gone", async () => {
    let asked = 0;
    setup(null, {
      [`GET /api/streams/${ID}`]: () => {
        asked += 1;
        return asked === 1
          ? Response.json(streamView({ switching: "720" }))
          : Response.json({ code: "not_found", message: "no such stream" }, { status: 404 });
      },
    });
    expect(await screen.findByTestId("live-player")).toBeInTheDocument();
    expect(await screen.findByText("This stream is gone")).toBeInTheDocument();
    expect(screen.queryByTestId("live-player")).not.toBeInTheDocument();
  });

  it("goes back to the page it was opened from", async () => {
    const { router } = setup(streamView(), {}, "/downloads");
    await screen.findByTestId("live-player");
    const back = within(screen.getByRole("main")).getByRole("link", { name: "Downloads" });
    expect(back).toHaveAttribute("href", "/downloads");
    await userEvent.click(back);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/downloads");
    });
  });

  it("keeps its player, the Stats panel open, while a jump loads the next period", async () => {
    let jumped = false;
    setup(null, {
      [`GET /api/streams/${ID}`]: () => Response.json(jumped ? onDemand(1, 1798) : onDemand(0, 0)),
      [`POST /api/streams/${ID}/jump`]: () => {
        jumped = true;
        return Response.json(onDemand(0, 0));
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Stats" }));
    expect(screen.getByTestId("on-demand-player")).toHaveAttribute("data-stats", "on");
    const player = screen.getByTestId("on-demand-player");
    await userEvent.click(screen.getByRole("button", { name: "Jump to 30:00" }));
    await waitFor(
      () => {
        expect(screen.getByTestId("on-demand-player")).toHaveAttribute("data-period", "1");
      },
      { timeout: 3000 },
    );
    expect(screen.getByTestId("on-demand-player")).toHaveAttribute("data-stats", "on");
    // The same player (a new one would leave fullscreen).
    expect(screen.getByTestId("on-demand-player")).toBe(player);
  });

  it("leaves the stream as the page goes, so its pull can stop", async () => {
    let keepalive: boolean | undefined;
    const { router } = setup(streamView(), {
      [`DELETE /api/streams/${ID}`]: (init) => {
        keepalive = init?.keepalive;
        return new Response(null, { status: 204 });
      },
    });
    await screen.findByTestId("live-player");
    await router.navigate({ to: "/downloads" });
    await waitFor(() => {
      expect(keepalive).toBe(true);
    });
  });
});
