import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { itemKey } from "@/api/library";

import { ITEM_ID, itemFixture } from "../test/libraryItem";
import {
  elsewhere,
  libraryPage,
  LIST_ID,
  mediaPlays,
  mini,
  miniPlayer,
  openAt,
  OTHER_ID,
  plain,
  playingElsewhere,
  playlist,
  video,
} from "../test/playbackApp";
import { streamView } from "../test/streams";
import { ends, plays } from "../test/videoPlayer";

/** The mini player (docs/library.md "Mini player") while the server is slow or away. */

vi.mock("@/library/playable", () => ({
  canPlayOriginal: () => true,
  hasNativeHls: () => false,
  capabilities: () => ({ copyVideo: true, copyAudio: true }),
}));
vi.mock("@/library/Player", () => import("../test/videoPlayer"));

beforeEach(mediaPlays);
afterEach(() => {
  localStorage.clear();
});

/** An answer the test gives when it likes. */
function held() {
  let give: (r: Response) => void = () => undefined;
  const answer = new Promise<Response>((resolve) => {
    give = resolve;
  });
  return {
    answer,
    give: (r: Response) =>
      act(async () => {
        give(r);
        await new Promise((done) => setTimeout(done, 20));
      }),
  };
}

const close = async () =>
  userEvent.click(within(await miniPlayer()).getByRole("button", { name: "Close mini player" }));

describe("a video in the mini player", () => {
  it("plays on when asking about it again fails, and closes once it is gone", async () => {
    let status = 200;
    const { go, client } = await openAt(`/library/${ITEM_ID}`, {
      [`GET /api/library/${ITEM_ID}`]: () =>
        status === 200
          ? Response.json(itemFixture)
          : Response.json(
              { code: status === 404 ? "not_found" : "internal", message: "no" },
              { status },
            ),
    });
    const el = await video();
    act(() => {
      plays(el);
    });
    await go("/downloads");
    await miniPlayer();
    status = 500;
    await act(() => client.invalidateQueries({ queryKey: itemKey(ITEM_ID) }));
    expect(client.getQueryState(itemKey(ITEM_ID))?.status).toBe("error");
    expect(await miniPlayer()).toContainElement(el);
    status = 404;
    await act(() => client.invalidateQueries({ queryKey: itemKey(ITEM_ID) }));
    await waitFor(() => {
      expect(mini()).toBeNull();
    });
  });

  it("isn't followed by its playlist's next once another of its videos is opened", async () => {
    const next = held();
    const { calls, router } = await openAt(
      `/library/${ITEM_ID}?list=${LIST_ID}`,
      playlist([ITEM_ID], { cursor: "more", next: () => next.answer }),
    );
    const el = await video();
    const asked = () => plain(calls).filter((c) => c === "GET /api/library").length;
    await waitFor(() => {
      expect(asked()).toBeGreaterThan(0);
    });
    await screen.findByRole("heading", { name: "Road trip" });
    act(() => {
      plays(el);
    });
    const before = asked();
    act(() => {
      ends(el);
    });
    await waitFor(() => {
      expect(asked()).toBe(before + 1);
    });
    act(() => {
      router.history.push(`/library/${OTHER_ID}?list=${LIST_ID}`);
    });
    await waitFor(() => {
      expect(screen.getByTestId("video")).toHaveAttribute("title", "Sintel");
    });
    await next.give(libraryPage(["0190a3f2-7c1e-7000-8000-0000000000ca"]));
    expect(router.state.location.pathname).toBe(`/library/${OTHER_ID}`);
  });
});

describe("going on with another device's stream", () => {
  const view = streamView();
  const offered = (start: Promise<Response>) => ({
    ...playingElsewhere(
      elsewhere({ source: { kind: "stream", url: "https://example.com/v", live: false } }),
    ),
    "POST /api/streams": () => start,
    [`GET /api/streams/${view.id}`]: () => Response.json({ ...view, state: "starting" }),
    [`DELETE /api/streams/${view.id}`]: () => new Response(null, { status: 204 }),
  });
  const starts = (calls: Parameters<typeof plain>[0]) =>
    plain(calls).filter((c) => c === "POST /api/streams").length;

  it("starts it once, however often it is pressed", async () => {
    const start = held();
    const { calls } = await openAt("/downloads", offered(start.answer));
    const card = await miniPlayer();
    await userEvent.click(within(card).getByRole("button", { name: "Expand" }));
    await userEvent.click(within(card).getByRole("button", { name: "Expand" }));
    await waitFor(() => {
      expect(starts(calls)).toBeGreaterThan(0);
    });
    await start.give(Response.json(view, { status: 201 }));
    expect(starts(calls)).toBe(1);
  });

  it("gives way to a video opened meanwhile, and leaves the stream", async () => {
    const start = held();
    const { calls, go } = await openAt("/downloads", offered(start.answer));
    await userEvent.click(within(await miniPlayer()).getByRole("button", { name: /^Resume/ }));
    await waitFor(() => {
      expect(starts(calls)).toBe(1);
    });
    await go(`/library/${ITEM_ID}`);
    const el = await video();
    await start.give(Response.json(view, { status: 201 }));
    expect(el.isConnected).toBe(true);
    expect(mini()).toBeNull();
    expect(plain(calls)).toContain(`DELETE /api/streams/${view.id}`);
  });

  it("doesn't start playing once closed", async () => {
    const start = held();
    const { calls } = await openAt("/downloads", offered(start.answer));
    await userEvent.click(within(await miniPlayer()).getByRole("button", { name: /^Resume/ }));
    await waitFor(() => {
      expect(starts(calls)).toBe(1);
    });
    await close();
    await start.give(Response.json(view, { status: 201 }));
    expect(mini()).toBeNull();
    expect(plain(calls)).toContain(`DELETE /api/streams/${view.id}`);
  });

  it("isn't offered on a watch page, which is about to play its own", async () => {
    const { calls } = await openAt(`/library/${ITEM_ID}`, {
      ...playingElsewhere(elsewhere()),
      [`GET /api/library/${ITEM_ID}`]: () => new Promise<Response>(() => undefined),
    });
    await waitFor(() => {
      expect(plain(calls)).toContain("GET /api/me/playing");
    });
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(mini()).toBeNull();
  });
});
