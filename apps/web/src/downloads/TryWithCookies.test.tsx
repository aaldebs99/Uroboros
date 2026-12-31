import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import { admin, api, download, member, PID, T } from "@/test/downloadsPage";
import { renderInRouter } from "@/test/render";

import { DownloadsPage } from "./DownloadsPage";
import { LiveEventsProvider } from "./LiveEvents";

const REQUEST = "0190a3f2-7c1e-7000-8000-0000000000e1";
const failed = (over: Record<string, unknown> = {}) =>
  download({ state: "failed", errorKind: "private", site: "youtube.com", ...over });
const saved = (site: string, state = "ok") => ({ site, state, savedAt: T, lastUsedAt: null });
const link = (over: Record<string, unknown> = {}) => ({
  id: REQUEST,
  url: "https://www.youtube.com/watch?v=a",
  profileId: PID,
  state: "failed",
  kind: null,
  title: null,
  groups: [],
  errorKind: "age_restricted",
  errorMessage: null,
  stderrTail: [],
  retryAt: null,
  selected: null,
  site: "youtube.com",
  withCookies: false,
  createdAt: T,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
  act(() => {
    toast.dismiss();
  });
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
  downloads: unknown[],
  {
    sites = [saved("youtube.com")],
    me = member,
    request = null,
    over = {},
  }: {
    sites?: unknown[];
    me?: typeof member | typeof admin;
    request?: Record<string, unknown> | null;
    over?: Parameters<typeof api>[0];
  } = {},
) {
  const calls = api({
    "GET /api/downloads": () => Response.json(downloads),
    "GET /api/me/site-cookies": () => Response.json({ enabled: true, sites }),
    "POST /api/me/site-cookies/use": () => new Response(null, { status: 204 }),
    [`GET /api/downloads/requests/${REQUEST}`]: () => Response.json(request),
    ...over,
  });
  await renderInRouter(
    <LiveEventsProvider>
      <KeepClient />
      <Toaster />
      <DownloadsPage me={me} requestId={request === null ? null : REQUEST} />
    </LiveEventsProvider>,
  );
  await waitFor(() => {
    expect(calls.some((c) => c.path === "/api/downloads")).toBe(true);
  });
  const used = () => calls.filter((c) => c.path === "/api/me/site-cookies/use").map((c) => c.body);
  return { calls, used };
}
const button = () => screen.queryByRole("button", { name: "Try with my cookies" });

describe("trying a failed download with one's cookies", () => {
  it("asks each time first, saying what it risks, and then tries that one", async () => {
    const { used } = await page([failed()]);
    await userEvent.click(await screen.findByRole("button", { name: "Try with my cookies" }));
    const ask = screen.getByRole("alertdialog", {
      name: "Use your youtube.com cookies for this video?",
    });
    expect(ask).toHaveTextContent(/signed in as you, and the site may ban your account/);
    expect(ask).toHaveTextContent(/covers this video only/);
    expect(used()).toEqual([]);
    await userEvent.click(within(ask).getByRole("button", { name: "Use my cookies" }));
    await waitFor(() => {
      expect(used()).toEqual([{ kind: "download", id: download().id }]);
    });
  });

  it.each([
    ["went through", 204, "Trying again with your cookies."],
    ["failed", 500, "The server failed. Try again later."],
  ])("says how it %s though its row moved on before the answer", async (_how, status, said) => {
    let answer: (r: Response) => void = () => undefined;
    let row = failed();
    await page([], {
      over: {
        "GET /api/downloads": () => Response.json([row]),
        "POST /api/me/site-cookies/use": () =>
          new Promise<Response>((done) => {
            answer = done;
          }),
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Try with my cookies" }));
    await userEvent.click(screen.getByRole("button", { name: "Use my cookies" }));
    // The live event comes in first: the row waits its turn, without a button.
    row = failed({ state: "queued", errorKind: null, withCookies: true });
    await act(async () => {
      await client?.invalidateQueries({ queryKey: ["api", "downloads"] });
    });
    await waitFor(() => {
      expect(button()).toBeNull();
    });
    answer(
      status === 204
        ? new Response(null, { status })
        : Response.json({ code: "internal", message: "no" }, { status }),
    );
    expect(await screen.findByText(said)).toBeInTheDocument();
  });

  it("does nothing when the question is cancelled", async () => {
    const { used } = await page([failed()]);
    await userEvent.click(await screen.findByRole("button", { name: "Try with my cookies" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(used()).toEqual([]);
  });

  it("is there while a rate limit is waited out", async () => {
    const retryAt = new Date(Date.now() + 600_000).toISOString();
    const limited = { state: "queued", errorKind: "rate_limited", retryAt };
    await page([failed(limited)]);
    expect(await screen.findByRole("button", { name: "Try with my cookies" })).toBeInTheDocument();
  });

  it.each([
    ["none are saved for its site", failed(), { sites: [saved("vimeo.com")] }],
    ["the saved ones no longer open", failed(), { sites: [saved("youtube.com", "unreadable")] }],
    ["an account wouldn't help", failed({ errorKind: "geo_blocked" }), {}],
    ["it never may have them", failed({ site: null }), {}],
    ["it is running", failed({ state: "running", errorKind: null }), {}],
    ["it waits its turn", failed({ state: "queued", errorKind: null }), {}],
    [
      "it is another person's, seen by an admin",
      failed({ owner: { id: admin.id.replace(/1$/, "9"), displayName: "Bo" } }),
      { me: admin },
    ],
  ])("isn't offered when %s", async (_why, row, opts) => {
    await page([row], opts);
    expect(await screen.findByText("Big Buck Bunny")).toBeInTheDocument();
    // Long enough for the saved cookies to have come in, where they are asked for.
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
    });
    expect(button()).toBeNull();
  });

  it("says when one goes with them, and what a limited account means", async () => {
    await page([
      download({ withCookies: true, site: "youtube.com" }),
      failed({ id: REQUEST, title: "Limited", errorKind: "rate_limited" }),
    ]);
    expect(await screen.findByText(/with your cookies/)).toBeInTheDocument();
    expect(
      screen.getByText("The site is limiting your account too. Wait a while before trying again."),
    ).toBeInTheDocument();
  });

  it("doesn't tell an admin that another person's limit is on their account", async () => {
    const owner = { id: admin.id.replace(/1$/, "9"), displayName: "Bo" };
    await page([failed({ owner, errorKind: "rate_limited", withCookies: true })], { me: admin });
    expect(await screen.findByText("The site is limiting their account too.")).toBeInTheDocument();
    expect(screen.queryByText(/your account/)).toBeNull();
  });

  it("doesn't blame the account for what no account would change", async () => {
    await page([failed({ errorKind: "storage", withCookies: true })]);
    expect(await screen.findByText("It was tried with your cookies.")).toBeInTheDocument();
    expect(screen.queryByText(/another account/)).toBeNull();
  });

  it("doesn't promise a retry of what has failed for good", async () => {
    await page([failed({ errorKind: "network" })]);
    expect(
      await screen.findByText("The site couldn't be reached, or refused."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/It will retry/)).toBeNull();
  });

  it("tries a pasted link that failed, for that link", async () => {
    const { used } = await page([], { request: link() });
    await userEvent.click(await screen.findByRole("button", { name: "Try with my cookies" }));
    const ask = screen.getByRole("alertdialog", {
      name: "Use your youtube.com cookies for this link?",
    });
    await userEvent.click(within(ask).getByRole("button", { name: "Use my cookies" }));
    await waitFor(() => {
      expect(used()).toEqual([{ kind: "request", id: REQUEST }]);
    });
  });
});

describe("picking from a playlist opened with one's cookies", () => {
  const entry = (id: string) => ({
    id,
    extractor: "Youtube",
    url: `https://www.youtube.com/watch?v=${id}`,
    title: `Video ${id}`,
    duration: 61,
    uploader: null,
    thumbnailUrl: null,
  });
  const list = (withCookies: boolean) =>
    link({
      state: "choosing",
      kind: "playlist",
      title: "Mine",
      errorKind: null,
      withCookies,
      groups: [{ name: "Mine", ticked: true, truncated: false, entries: [entry("a"), entry("b")] }],
    });
  const queued = {
    [`POST /api/downloads/requests/${REQUEST}/queue`]: () =>
      Response.json({ queued: 2, skipped: 0 }),
  };
  const queueBody = (calls: { path: string; body: unknown }[]) =>
    calls.find((c) => c.path.endsWith("/queue"))?.body;

  it("leaves them out unless ticked", async () => {
    const { calls } = await page([], { request: list(true), over: queued });
    const tick = await screen.findByRole("checkbox", { name: "Use my cookies for these 2 videos" });
    expect(tick).not.toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Queue 2 videos" }));
    await waitFor(() => {
      expect(queueBody(calls)).toEqual({ entryIds: ["a", "b"] });
    });
  });

  it("sends the tick, which says what it risks", async () => {
    const { calls } = await page([], { request: list(true), over: queued });
    await userEvent.click(await screen.findByRole("checkbox", { name: "Video b" }));
    const tick = screen.getByRole("checkbox", { name: "Use my cookies for this video" });
    expect(tick).toHaveAccessibleDescription(/may ban your account/);
    await userEvent.click(tick);
    await userEvent.click(screen.getByRole("button", { name: "Queue 1 videos" }));
    await waitFor(() => {
      expect(queueBody(calls)).toEqual({ entryIds: ["a"], useCookies: true });
    });
  });

  it("has no tick on a list opened without them", async () => {
    await page([], { request: list(false) });
    expect(await screen.findByRole("checkbox", { name: "Video a" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Use my cookies/ })).toBeNull();
  });
});
