import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Download } from "@uroboros/contract";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import { DESKTOP_QUERY } from "@/lib/media";
import { download } from "@/test/downloadsPage";
import { fakeApi, type Handler } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";

import { askRoomQuery } from "./askRoom";
import { AskToasts } from "./AskToasts";

const GB = 1024 ** 3;
const id = (n: number) => `0190a3f2-7c1e-7000-8000-${String(n).padStart(12, "0")}`;

/** Download `n`, running, or held for its size with its toast on or dismissed. */
const make = (n: number, sizeHold: Download["sizeHold"] = null): Download =>
  Download.parse({
    ...download({
      id: id(n),
      title: `Video ${String(n)}`,
      state: sizeHold === null ? "running" : "queued",
      sizeHold,
    }),
    audioOnly: false,
    video: null,
    hidden: false,
  });
const held = (n: number, toastOn = true): Download =>
  make(n, { expectedBytes: Math.round(34.2 * GB), limitBytes: 30 * GB, toast: toastOn });

const offer = {
  kind: "download",
  id: id(99),
  title: "Private video",
  site: "youtube.com",
  errorKind: "private",
  waiting: false,
};

afterEach(() => {
  vi.unstubAllGlobals();
  act(() => {
    toast.dismiss();
  });
});

/** A window `md` and up, or a phone's. */
function windowIs(desktop: boolean, tall = desktop) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === DESKTOP_QUERY ? desktop : query === askRoomQuery(1) && tall,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

/** The server's active downloads, and what answers change of them. */
async function app(downloads: Download[], over: Record<string, Handler> = {}) {
  const state = { downloads };
  const drop = (gone: string) => () => {
    state.downloads = state.downloads.filter((d) => d.id !== gone);
    return new Response(null, { status: 204 });
  };
  const putOff = (gone: string) => () => {
    state.downloads = state.downloads.map((d) =>
      d.id === gone && d.sizeHold !== null
        ? { ...d, sizeHold: { ...d.sizeHold, toast: false } }
        : d,
    );
    return new Response(null, { status: 204 });
  };
  const calls = fakeApi({
    "GET /api/downloads": () => Response.json(state.downloads),
    ...Object.fromEntries(
      downloads.flatMap((d) => [
        [`POST /api/downloads/${d.id}/confirm`, drop(d.id)],
        [`POST /api/downloads/${d.id}/cancel`, drop(d.id)],
        [`POST /api/downloads/${d.id}/dismiss`, putOff(d.id)],
      ]),
    ),
    ...over,
  });
  await renderInRouter(
    <>
      <AskToasts />
      <Toaster />
    </>,
  );
  await waitFor(() => {
    expect(calls.some((c) => c.path === "/api/downloads")).toBe(true);
  });
  const posts = () => calls.filter((c) => c.method === "POST").map((c) => c.path);
  const offered = () => calls.some((c) => c.path === "/api/me/site-cookies/offers");
  return { posts, offered };
}
const cards = () =>
  within(screen.getByRole("list", { name: "Waiting for your answer" })).getAllByRole("listitem");

describe("the toasts that ask", () => {
  it("say what waits, how large it is and the limit", async () => {
    windowIs(true);
    await app([held(1)]);
    expect(await screen.findByText("Large download needs your OK")).toBeInTheDocument();
    const [card] = cards();
    expect(within(card as HTMLElement).getByText("Video 1")).toBeInTheDocument();
    expect(
      within(card as HTMLElement).getByText("About 34.2 GB, over the 30 GB limit."),
    ).toBeInTheDocument();
  });

  it("lets it download, and goes", async () => {
    const { posts } = await app([held(1)]);
    await userEvent.click(await screen.findByRole("button", { name: "Download Video 1" }));
    await waitFor(() => {
      expect(screen.queryByText("Large download needs your OK")).toBeNull();
    });
    expect(posts()).toEqual([`/api/downloads/${id(1)}/confirm`]);
  });

  it("cancels it, and goes", async () => {
    const { posts } = await app([held(1)]);
    await userEvent.click(await screen.findByRole("button", { name: "Cancel Video 1" }));
    await waitFor(() => {
      expect(screen.queryByText("Large download needs your OK")).toBeNull();
    });
    expect(posts()).toEqual([`/api/downloads/${id(1)}/cancel`]);
  });

  it("is dismissed with the X, at once, telling the server", async () => {
    let answer: (r: Response) => void = () => undefined;
    const { posts } = await app([held(1)], {
      [`POST /api/downloads/${id(1)}/dismiss`]: () =>
        new Promise<Response>((done) => {
          answer = done;
        }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss Video 1" }));
    // Before the server has answered.
    await waitFor(() => {
      expect(screen.queryByText("Large download needs your OK")).toBeNull();
    });
    expect(posts()).toEqual([`/api/downloads/${id(1)}/dismiss`]);
    answer(new Response(null, { status: 204 }));
  });

  it("comes back, and says why, when it couldn't be dismissed or answered", async () => {
    const away = () =>
      Response.json({ code: "internal", message: "Database is away" }, { status: 500 });
    await app([held(1)], {
      [`POST /api/downloads/${id(1)}/dismiss`]: away,
      [`POST /api/downloads/${id(1)}/confirm`]: away,
    });
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss Video 1" }));
    expect(await screen.findByText("The server failed. Try again later.")).toBeInTheDocument();
    const again = await screen.findByRole("button", { name: "Download Video 1" });
    await userEvent.click(again);
    await waitFor(() => {
      expect(again).toBeEnabled();
    });
    expect(screen.getByText("Large download needs your OK")).toBeInTheDocument();
  });

  it("asks nothing of one dismissed elsewhere, or not held", async () => {
    windowIs(true);
    await app([held(1, false), make(2), held(3)]);
    // The third is on screen, so the list has loaded.
    expect(await screen.findByText("Video 3")).toBeInTheDocument();
    expect(cards()).toHaveLength(1);
  });

  it("keep their places as others come and the list is told of anew", async () => {
    windowIs(true);
    const at = (d: Download, minute: number) => ({
      ...d,
      createdAt: `2026-11-22T10:0${String(minute)}:00.000Z`,
    });
    // As the live events leave the list: the latest one told of first.
    await app([at(held(2), 2), at(held(3), 3), at(held(1), 1)]);
    await screen.findByText("Video 1");
    expect(cards().map((c) => /Video \d/.exec(c.textContent)?.[0])).toEqual([
      "Video 1",
      "Video 2",
      "Video 3",
    ]);
  });

  it("stays dismissed though an older answer about the list comes in late", async () => {
    let late: (r: Response) => void = () => undefined;
    let lists = 0;
    const seen = { dismissed: false };
    let saved: () => void = () => undefined;
    const saving = new Promise<void>((done) => {
      saved = done;
    });
    await app([held(1)], {
      "GET /api/downloads": (init) => {
        if (++lists !== 2) return Response.json([held(1, !seen.dismissed)]);
        // The second, asked for before the X and answered after it.
        return new Promise<Response>((done, fail) => {
          late = done;
          init?.signal?.addEventListener("abort", () => {
            fail(new DOMException("aborted", "AbortError"));
          });
        });
      },
      [`POST /api/downloads/${id(1)}/confirm`]: () =>
        Response.json({ code: "internal", message: "no" }, { status: 500 }),
      [`POST /api/downloads/${id(1)}/dismiss`]: async () => {
        await saving;
        seen.dismissed = true;
        return new Response(null, { status: 204 });
      },
    });
    // An answer that fails, which has the list asked for again.
    await userEvent.click(await screen.findByRole("button", { name: "Download Video 1" }));
    await waitFor(() => {
      expect(lists).toBe(2);
    });
    await userEvent.click(screen.getByRole("button", { name: "Dismiss Video 1" }));
    await waitFor(() => {
      expect(screen.queryByText("Large download needs your OK")).toBeNull();
    });
    const settled = () =>
      act(async () => {
        await new Promise((done) => setTimeout(done, 50));
      });
    // It comes in while the dismissal is still being saved, then that is saved.
    late(Response.json([held(1)]));
    await settled();
    expect(screen.queryByText("Large download needs your OK")).toBeNull();
    saved();
    await settled();
    expect(screen.queryByText("Large download needs your OK")).toBeNull();
  });

  it("asks of up to three at once on a desktop, each apart", async () => {
    windowIs(true);
    const { posts } = await app([held(1), held(2), held(3)]);
    await screen.findByText("Video 3");
    expect(cards()).toHaveLength(3);
    // Each X says which it puts off.
    for (const n of [1, 2, 3]) {
      expect(screen.getByRole("button", { name: `Dismiss Video ${String(n)}` })).toBeEnabled();
    }
    await userEvent.click(screen.getByRole("button", { name: "Download Video 2" }));
    await waitFor(() => {
      expect(cards()).toHaveLength(2);
    });
    expect(posts()).toEqual([`/api/downloads/${id(2)}/confirm`]);
  });

  it.each([
    ["more than three on a desktop", true, 4, "About 136.8 GB in all."],
    ["more than one on a phone", false, 2, "About 68.4 GB in all."],
    ["more than one in a short window", "short", 2, "About 68.4 GB in all."],
  ] as const)("folds %s into one that leads to Downloads", async (_what, size, count, total) => {
    windowIs(size !== false, size === true);
    const { posts } = await app(Array.from({ length: count }, (_, i) => held(i + 1)));
    expect(
      await screen.findByText(`${String(count)} large downloads need your OK`),
    ).toBeInTheDocument();
    expect(cards()).toHaveLength(1);
    expect(screen.getByText(total)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Review" })).toHaveAttribute("href", "/downloads");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss all" }));
    await waitFor(() => {
      expect(screen.queryByText(/need your OK/)).toBeNull();
    });
    expect(posts()).toHaveLength(count);
  });

  it.each([
    ["after one on a desktop", true, 1, true],
    ["after two on a desktop", true, 2, true],
    ["not beside three on a desktop", true, 3, false],
    ["not beside four folded into one, but after it", true, 4, true],
    ["not on a phone that has one to ask", false, 1, false],
    ["not on a phone that has some folded into one", false, 2, false],
  ] as const)(
    "ask about cookies last, while there is room: %s",
    async (_when, desktop, n, asked) => {
      windowIs(desktop);
      const calls = await app(
        Array.from({ length: n }, (_, i) => held(i + 1)),
        { "GET /api/me/site-cookies/offers": () => Response.json([offer]) },
      );
      await screen.findAllByText(/large downloads? needs? your OK/i);
      await waitFor(() => {
        expect(calls.offered()).toBe(true);
      });
      await act(async () => {
        await new Promise((done) => setTimeout(done, 20));
      });
      const last = cards().at(-1);
      if (asked) expect(last).toHaveTextContent("Try with your cookies?");
      else expect(screen.queryByText("Try with your cookies?")).toBeNull();
    },
  );

  it("stays when the other toasts are dismissed, as opening the bell does", async () => {
    const { dismissToasts } = await import("@/components/ui/sonner");
    await app([held(1)]);
    await screen.findByText("Large download needs your OK");
    act(() => {
      dismissToasts();
    });
    expect(screen.getByText("Large download needs your OK")).toBeInTheDocument();
  });
});
