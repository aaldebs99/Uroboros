import type { StreamView } from "@uroboros/contract";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ID, setup } from "../test/streamPage";
import { streamView } from "../test/streams";
import type { QualityOption } from "./streamQualities";

/**
 * Switching a stream's quality from its player's Quality menu (docs/streams.md "Switching
 * quality"): a video on demand where it plays, a live stream onto the pull at that height.
 */

/** The menu, as the players get it from the page: its options as buttons, and what plays. */
interface Menu {
  value: string;
  options: QualityOption[];
  onSwitch: (option: QualityOption, at?: number) => void;
}
function MenuButtons({ quality, at }: { quality: Menu | null; at?: number }) {
  return (
    <>
      <span data-testid="quality">{quality?.value ?? "none"}</span>
      {quality?.options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => {
            quality.onSwitch(o, at);
          }}
        >
          quality {o.label}
        </button>
      ))}
    </>
  );
}

vi.mock("./LivePlayer", () => ({
  LivePlayer: (p: { view: StreamView; quality: Menu | null }) => (
    <div data-testid="live-player" data-stream={p.view.streamId ?? ""}>
      <MenuButtons quality={p.quality} />
    </div>
  ),
}));
vi.mock("./OnDemandPlayer", () => ({
  OnDemandPlayer: (p: { view: StreamView; quality: Menu | null }) => (
    <div data-testid="on-demand-player" data-period={String(p.view.period?.n)}>
      <MenuButtons quality={p.quality} at={61.5} />
    </div>
  ),
}));

afterEach(() => {
  toast.dismiss();
});

const OFFERS: StreamView["offers"] = {
  video: [
    { height: 1080, fps: 60, codecs: ["h264"] },
    { height: 480, fps: 30, codecs: ["h264"] },
  ],
  audio: true,
};
const NEXT_STREAM = "0190a3f2-7c1e-7000-8000-0000000000f2";

const onDemand = (over: Partial<StreamView> = {}) =>
  streamView({
    mode: "on_demand",
    duration: 3600,
    period: { n: 0, startS: 0, fromS: 0 },
    pulled: { startS: 0, endS: 120 },
    offers: OFFERS,
    ...over,
  });
const live = (over: Partial<StreamView> = {}) => streamView({ offers: OFFERS, ...over });

describe("a stream's Quality menu", () => {
  it("offers what the source has, marking what plays", async () => {
    setup(live());
    expect(await screen.findByRole("button", { name: "quality 1080p60" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "quality 480p" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "quality Audio only" })).toBeInTheDocument();
    expect(screen.getByTestId("quality")).toHaveTextContent("1080");
  });

  it("isn't offered with nothing to switch to", async () => {
    setup(live({ offers: { video: [{ height: 1080, fps: 60, codecs: ["h264"] }], audio: false } }));
    expect(await screen.findByTestId("quality")).toHaveTextContent("none");
  });

  it("switches a video on demand where it plays, saying so until the new period plays", async () => {
    let switched = false;
    const { calls } = setup(null, {
      [`GET /api/streams/${ID}`]: () =>
        Response.json(
          switched
            ? onDemand({ quality: "480", period: { n: 1, startS: 60, fromS: 61.5 } })
            : onDemand(),
        ),
      [`POST /api/streams/${ID}/quality`]: () => {
        switched = true;
        // The new period plays only once its first part is stored.
        return Response.json(onDemand({ quality: "480" }), { status: 202 });
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "quality 480p" }));
    expect(await screen.findByText("Switching to 480p…")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      quality: "480",
      // jsdom can't say what it decodes: H.264 alone.
      videoCodecs: [],
      at: 61.5,
    });
    await waitFor(
      () => {
        expect(screen.getByTestId("on-demand-player")).toHaveAttribute("data-period", "1");
      },
      { timeout: 3000 },
    );
    expect(screen.queryByText("Switching to 480p…")).not.toBeInTheDocument();
  });

  it("moves a live stream onto the pull at that height, its player loaded again there", async () => {
    let asked = 0;
    const { calls } = setup(null, {
      [`GET /api/streams/${ID}`]: () =>
        Response.json(asked > 0 ? live({ streamId: NEXT_STREAM, quality: "480" }) : live()),
      [`POST /api/streams/${ID}/quality`]: () => {
        asked++;
        // The old pull plays on until the new one has a part.
        return Response.json(live({ switching: "480" }), { status: 202 });
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "quality 480p" }));
    expect(await screen.findByText("Switching to 480p…")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      quality: "480",
      videoCodecs: [],
    });
    await waitFor(
      () => {
        expect(screen.getByTestId("live-player")).toHaveAttribute("data-stream", NEXT_STREAM);
      },
      { timeout: 3000 },
    );
    expect(screen.queryByText("Switching to 480p…")).not.toBeInTheDocument();
  });

  it("says why a live switch failed, playing on what it had", async () => {
    let asked = 0;
    setup(null, {
      [`GET /api/streams/${ID}`]: () =>
        Response.json(asked > 0 ? live({ switchError: "yt-dlp found no 480p." }) : live()),
      [`POST /api/streams/${ID}/quality`]: () => {
        asked++;
        return Response.json(live({ switching: "480" }), { status: 202 });
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "quality 480p" }));
    expect(
      await screen.findByText("Couldn't switch to 480p: yt-dlp found no 480p.", undefined, {
        timeout: 3000,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Switching to 480p…")).not.toBeInTheDocument();
  });

  it("says why a switch was refused", async () => {
    setup(onDemand(), {
      [`POST /api/streams/${ID}/quality`]: () =>
        Response.json(
          { code: "conflict", message: "This stream has no 480p version." },
          { status: 409 },
        ),
    });
    await userEvent.click(await screen.findByRole("button", { name: "quality 480p" }));
    expect(await screen.findByText("This stream has no 480p version.")).toBeInTheDocument();
    expect(screen.queryByText("Switching to 480p…")).not.toBeInTheDocument();
  });
});
