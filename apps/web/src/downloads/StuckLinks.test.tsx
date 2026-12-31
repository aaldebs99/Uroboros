import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { downloadKeys } from "@/api/downloads";
import { api, member, PID, T } from "@/test/downloadsPage";
import type { Handler } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";

import { DownloadsPage } from "./DownloadsPage";
import { LiveEventsProvider } from "./LiveEvents";

const ID = "0190a3f2-7c1e-7000-8000-0000000000e1";
const URL_ = "https://www.youtube.com/watch?v=private";
const link = (over: Record<string, unknown> = {}) => ({
  id: ID,
  url: URL_,
  profileId: PID,
  state: "failed",
  kind: null,
  title: null,
  groups: [],
  errorKind: "private",
  errorMessage: null,
  stderrTail: ["ERROR: Private video"],
  retryAt: null,
  selected: null,
  site: "youtube.com",
  withCookies: false,
  createdAt: T,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The page's own cache, for a test to do what a live event would. */
let client: QueryClient | undefined;
function KeepClient() {
  const own = useQueryClient();
  useEffect(() => {
    client = own;
  }, [own]);
  return null;
}

async function page(
  links: unknown[],
  {
    cookies = true,
    requestId = null,
    links: answer,
  }: { cookies?: boolean; requestId?: string | null; links?: Handler } = {},
) {
  const state = { links };
  const saved = { site: "youtube.com", state: "ok", savedAt: T, lastUsedAt: null };
  const calls = api({
    "GET /api/downloads/links": answer ?? (() => Response.json(state.links)),
    "GET /api/me/site-cookies": () =>
      Response.json({ enabled: true, sites: cookies ? [saved] : [] }),
    "POST /api/me/site-cookies/use": () => {
      state.links = [link({ state: "probing", errorKind: null, withCookies: true })];
      return new Response(null, { status: 204 });
    },
    [`GET /api/downloads/requests/${ID}`]: () =>
      state.links.length === 0
        ? Response.json({ code: "not_found", message: "no such request" }, { status: 404 })
        : Response.json(state.links[0]),
    [`DELETE /api/downloads/requests/${ID}`]: () => {
      state.links = [];
      return new Response(null, { status: 204 });
    },
  });
  await renderInRouter(
    <LiveEventsProvider>
      <KeepClient />
      <DownloadsPage me={member} requestId={requestId} />
    </LiveEventsProvider>,
  );
  const removeElsewhere = () => {
    state.links = [];
    // What the live event has the page do.
    void client?.invalidateQueries({ queryKey: downloadKeys.ready });
  };
  return Object.assign(calls, { removeElsewhere });
}
const row = async () => {
  const list = await screen.findByRole("list", { name: "Downloads" });
  return within(await within(list).findByRole("listitem"));
};

describe("a pasted link that never became a download", () => {
  it("is in the queue with why, and can be tried with one's cookies from there", async () => {
    const calls = await page([link()]);
    const failed = await row();
    expect(failed.getByText(URL_)).toBeInTheDocument();
    expect(failed.getByText("This video is private.")).toBeInTheDocument();
    expect(screen.queryByText("Nothing downloaded yet.")).toBeNull();
    await userEvent.click(await failed.findByRole("button", { name: "Try with my cookies" }));
    await userEvent.click(screen.getByRole("button", { name: "Use my cookies" }));
    await waitFor(() => {
      expect(calls.find((c) => c.path === "/api/me/site-cookies/use")?.body).toEqual({
        kind: "request",
        id: ID,
      });
    });
    // It stays where it was while it is looked at with them.
    const trying = await row();
    expect(await trying.findByText("Looking at the link with your cookies…")).toBeInTheDocument();
    expect(trying.queryByRole("button", { name: "Try with my cookies" })).toBeNull();
  });

  it("says when their cookies didn't get it either, and can be tried again", async () => {
    await page([link({ withCookies: true })]);
    const failed = await row();
    expect(
      failed.getByText(
        "Your cookies didn't get it either. They may be for another account or channel than the one that can see it.",
      ),
    ).toBeInTheDocument();
    expect(failed.queryByText(/no longer accepts/)).toBeNull();
    expect(await failed.findByRole("button", { name: "Try with my cookies" })).toBeInTheDocument();
  });

  it("says when the site no longer accepts them, and how to get ones that last", async () => {
    const warning =
      "WARNING: [youtube] The provided YouTube account cookies are no longer valid. They have likely been rotated in the browser as a security measure.";
    await page([link({ withCookies: true, stderrTail: [warning, "ERROR: Private video"] })]);
    const failed = await row();
    expect(failed.getByText(/youtube\.com no longer accepts these cookies/)).toBeInTheDocument();
    expect(failed.queryByText(/another account/)).toBeNull();
    expect(failed.getByRole("link", { name: "How to export ones that last" })).toHaveAttribute(
      "href",
      "https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies",
    );
  });

  it("is there without any cookies saved, saying nothing of them, and can be removed", async () => {
    const calls = await page([link()], { cookies: false });
    const failed = await row();
    expect(failed.queryByText(/cookies/i)).toBeNull();
    await userEvent.click(failed.getByRole("button", { name: `Remove ${URL_}` }));
    expect(await screen.findByText("Nothing downloaded yet.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
  });

  it("says when one that waits out a rate limit tries again", async () => {
    const retryAt = new Date(Date.now() + 600_000).toISOString();
    await page([link({ state: "probing", errorKind: "rate_limited", retryAt })]);
    const waiting = await row();
    expect(waiting.getByText(/Trying again at/)).toBeInTheDocument();
    expect(await waiting.findByRole("button", { name: "Try with my cookies" })).toBeInTheDocument();
    // Nothing to remove while it is still to be looked at.
    expect(waiting.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("says when the failed links can't be fetched, rather than that there is nothing", async () => {
    await page([], {
      links: () => Response.json({ code: "internal", message: "no" }, { status: 500 }),
    });
    expect(await screen.findByText("The server failed. Try again later.")).toBeInTheDocument();
    expect(screen.queryByText("Nothing downloaded yet.")).toBeNull();
  });

  it("doesn't say there is nothing before they have come in", async () => {
    let answer: (r: Response) => void = () => undefined;
    const calls = await page([], {
      links: () =>
        new Promise<Response>((done) => {
          answer = done;
        }),
    });
    await waitFor(() => {
      expect(calls.some((c) => c.path === "/api/downloads")).toBe(true);
    });
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
    });
    expect(screen.queryByText("Nothing downloaded yet.")).toBeNull();
    answer(Response.json([]));
    expect(await screen.findByText("Nothing downloaded yet.")).toBeInTheDocument();
  });

  it("says in its panel that it was removed on another device, not that a preview expired", async () => {
    const calls = await page([link()], { requestId: ID });
    expect(await screen.findByText("This video is private.")).toBeInTheDocument();
    calls.removeElsewhere();
    expect(await screen.findByText("This link was removed.")).toBeInTheDocument();
    expect(screen.queryByText(/expired/)).toBeNull();
  });

  it("isn't listed a second time under its own panel", async () => {
    await page([link()], { requestId: ID });
    expect(await screen.findByText("This video is private.")).toBeInTheDocument();
    expect(screen.getAllByText(URL_)).toHaveLength(1);
  });
});
