import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import type { CookiesOffer } from "@uroboros/contract";
import { useEffect } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { cookieOffersKey } from "@/api/siteCookies";
import { Toaster } from "@/components/ui/sonner";
import { fakeApi, type Handler } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";

import { AskToasts } from "./AskToasts";

const id = (n: number) => `0190a3f2-7c1e-7000-8000-${String(n).padStart(12, "0")}`;
const offer = (n: number, over: Partial<CookiesOffer> = {}): CookiesOffer => ({
  kind: "download",
  id: id(n),
  title: `Video ${String(n)}`,
  site: "youtube.com",
  errorKind: "private",
  waiting: false,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
  act(() => {
    toast.dismiss();
  });
});

/** The app's own cache, for a test to do what a live event would. */
let client: QueryClient | undefined;
function KeepClient() {
  const own = useQueryClient();
  useEffect(() => {
    client = own;
  }, [own]);
  return null;
}

async function app(offers: CookiesOffer[], over: Record<string, Handler> = {}) {
  const state = { offers };
  const calls = fakeApi({
    "GET /api/downloads": () => Response.json([]),
    "GET /api/me/site-cookies/offers": () => Response.json(state.offers),
    "POST /api/me/site-cookies/use": (init) => {
      const { id: used } = JSON.parse(init?.body as string) as { id: string };
      state.offers = state.offers.filter((o) => o.id !== used);
      return new Response(null, { status: 204 });
    },
    "POST /api/me/site-cookies/offers/dismiss": (init) => {
      const { ids } = JSON.parse(init?.body as string) as { ids: string[] };
      state.offers = state.offers.filter((o) => !ids.includes(o.id));
      return new Response(null, { status: 204 });
    },
    ...over,
  });
  await renderInRouter(
    <>
      <KeepClient />
      <AskToasts />
      <Toaster />
    </>,
  );
  await waitFor(() => {
    expect(calls.some((c) => c.path === "/api/me/site-cookies/offers")).toBe(true);
  });
  return calls;
}
const posts = (calls: { method: string; path: string; body: unknown }[]) =>
  calls.filter((c) => c.method === "POST").map((c) => [c.path, c.body]);

describe("the toast that offers cookies", () => {
  it("says what failed and why, and asks once more before using them", async () => {
    const calls = await app([offer(1)]);
    expect(await screen.findByText("Try with your cookies?")).toBeInTheDocument();
    expect(screen.getByText("Video 1")).toBeInTheDocument();
    expect(screen.getByText("This video is private.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Use my cookies for Video 1" }));
    const ask = screen.getByRole("alertdialog", {
      name: "Use your youtube.com cookies for this video?",
    });
    expect(posts(calls)).toEqual([]);
    await userEvent.click(within(ask).getByRole("button", { name: "Use my cookies" }));
    await waitFor(() => {
      expect(screen.queryByText("Try with your cookies?")).toBeNull();
    });
    expect(posts(calls)).toEqual([["/api/me/site-cookies/use", { kind: "download", id: id(1) }]]);
  });

  it("asks about the one it was opened for, by name, though another takes its place meanwhile", async () => {
    const first = [offer(1), offer(2)];
    let offers = first;
    const calls = await app(first, {
      "GET /api/me/site-cookies/offers": () => Response.json(offers),
      "POST /api/me/site-cookies/offers/dismiss": () => new Response(null, { status: 204 }),
    });
    await userEvent.click(
      await screen.findByRole("button", { name: "Use my cookies for Video 1" }),
    );
    const ask = screen.getByRole("alertdialog");
    expect(ask).toHaveTextContent("Video 1");
    // Dismissed on another device while the question is open.
    offers = [offer(2)];
    await act(async () => {
      await client?.invalidateQueries({ queryKey: cookieOffersKey });
    });
    expect(await screen.findByText("Video 2")).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Video 1");
    await userEvent.click(within(ask).getByRole("button", { name: "Use my cookies" }));
    await waitFor(() => {
      expect(posts(calls)).toEqual([["/api/me/site-cookies/use", { kind: "download", id: id(1) }]]);
    });
  });

  it("says that one waiting out a rate limit goes on by itself", async () => {
    await app([offer(1, { waiting: true, errorKind: "rate_limited", kind: "request" })]);
    expect(
      await screen.findByText("youtube.com is limiting requests. It will try again by itself."),
    ).toBeInTheDocument();
  });

  it("stays until dismissed, at once and on the server", async () => {
    let answer: (r: Response) => void = () => undefined;
    const calls = await app([offer(1)], {
      "POST /api/me/site-cookies/offers/dismiss": () =>
        new Promise<Response>((done) => {
          answer = done;
        }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss Video 1" }));
    await waitFor(() => {
      expect(screen.queryByText("Try with your cookies?")).toBeNull();
    });
    expect(posts(calls)).toEqual([["/api/me/site-cookies/offers/dismiss", { ids: [id(1)] }]]);
    answer(new Response(null, { status: 204 }));
  });

  it("asks about one at a time, and puts them all off together", async () => {
    const calls = await app([offer(1), offer(2), offer(3)]);
    expect(await screen.findByText("Video 1")).toBeInTheDocument();
    expect(screen.queryByText("Video 2")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss Video 1" }));
    expect(await screen.findByText("Video 2")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss all 2" }));
    await waitFor(() => {
      expect(screen.queryByText("Try with your cookies?")).toBeNull();
    });
    expect(posts(calls).at(-1)).toEqual([
      "/api/me/site-cookies/offers/dismiss",
      { ids: [id(2), id(3)] },
    ]);
  });

  it("comes back, and says why, when it couldn't be answered", async () => {
    await app([offer(1)], {
      "POST /api/me/site-cookies/use": () =>
        Response.json(
          { code: "conflict", message: "you have no saved cookies for youtube.com" },
          { status: 409 },
        ),
    });
    await userEvent.click(
      await screen.findByRole("button", { name: "Use my cookies for Video 1" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Use my cookies" }));
    expect(
      await screen.findByText("you have no saved cookies for youtube.com"),
    ).toBeInTheDocument();
    expect(screen.getByText("Try with your cookies?")).toBeInTheDocument();
  });
});
