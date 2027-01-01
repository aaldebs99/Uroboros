import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { admin, api, download, member, PID, T } from "@/test/downloadsPage";
import { renderInRouter } from "@/test/render";

import { DownloadsPage } from "./DownloadsPage";
import { LiveEventsProvider } from "./LiveEvents";

/** Every row of the Downloads page leads to its page on the site it comes from. */

const REQUEST = "0190a3f2-7c1e-7000-8000-0000000000e1";
const LIST = "https://www.youtube.com/playlist?list=PL1";

const request = (over: Record<string, unknown> = {}) => ({
  id: REQUEST,
  url: "https://youtu.be/gone",
  profileId: PID,
  state: "failed",
  kind: null,
  title: null,
  groups: [],
  errorKind: "private",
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
});

async function page(
  over: Parameters<typeof api>[0],
  {
    me = member,
    requestId = null,
  }: { me?: typeof member | typeof admin; requestId?: string | null } = {},
) {
  api(over);
  await renderInRouter(
    <LiveEventsProvider>
      <DownloadsPage me={me} requestId={requestId} />
    </LiveEventsProvider>,
  );
}
const queue = (...rows: unknown[]) => ({ "GET /api/downloads": () => Response.json(rows) });
const open = (name: string) => screen.findByRole("link", { name: `Open ${name} on its site` });

function leadsTo(link: HTMLElement, url: string) {
  expect(link).toHaveAttribute("href", url);
  // In a tab of its own, which is told nothing of this one.
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noreferrer");
}
/** `b` comes right after `a` in the row, with no text between them, whatever wraps them. */
function follows(a: Element, b: Element): boolean {
  if ((a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) === 0) return false;
  const between = document.createRange();
  between.setStartAfter(a);
  between.setEndBefore(b);
  return between.toString() === "";
}

describe("the way to a download's own page", () => {
  it.each(["queued", "done", "failed", "cancelled"])(
    "is beside its source when %s",
    async (state) => {
      await page(queue(download({ state })));
      const link = await open("Big Buck Bunny");
      leadsTo(link, "https://www.youtube.com/watch?v=a");
      expect(follows(screen.getByText("youtube"), link)).toBe(true);
    },
  );

  it("stays as the speed takes the source's place", async () => {
    const progress = {
      phase: "downloading",
      percent: 62,
      downloadedBytes: 1,
      totalBytes: 2,
      speed: 8 * 1024 ** 2,
      eta: 13,
    };
    await page(queue(download({ progress })));
    const speed = await screen.findByText("8.0 MB/s · 0:13 left");
    const link = await open("Big Buck Bunny");
    leadsTo(link, "https://www.youtube.com/watch?v=a");
    expect(follows(link, speed)).toBe(true);
    expect(screen.queryByText("youtube")).toBeNull();
  });

  it("comes between the source and whose cookies it had", async () => {
    await page(queue(download({ state: "failed", errorKind: "private", withCookies: true })));
    const link = await open("Big Buck Bunny");
    expect(follows(screen.getByText("youtube"), link)).toBe(true);
    expect(follows(link, screen.getByText("· with your cookies"))).toBe(true);
  });

  it("goes by the link where there is no title, and comes after the owner for an admin", async () => {
    const owner = { id: REQUEST, displayName: "Bo" };
    await page(queue(download({ state: "done", title: null, owner })), { me: admin });
    (await screen.findByRole("checkbox", { name: "Everyone" })).click();
    const source = await screen.findByText("Bo · youtube");
    expect(follows(source, await open("https://www.youtube.com/watch?v=a"))).toBe(true);
  });

  it.each(["v=a", "/watch", "javascript:alert(1)", ""])(
    "isn't there for %j, which is no page to open",
    async (url) => {
      await page(queue(download({ state: "done", url })));
      expect(await screen.findByText("Big Buck Bunny")).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /^Open/ })).toBeNull();
    },
  );
});

describe("the way to what isn't a download yet", () => {
  it("is on a pasted link that failed, as it was pasted", async () => {
    await page({ "GET /api/downloads/links": () => Response.json([request()]) });
    const link = await open("https://youtu.be/gone");
    leadsTo(link, "https://youtu.be/gone");
    expect(follows(screen.getByText("youtube.com"), link)).toBe(true);
  });

  it("is on a playlist ready to pick, and stays as it opens in the picker", async () => {
    const ready = {
      id: REQUEST,
      url: LIST,
      title: "Alps 2026",
      kind: "playlist",
      entries: 7,
      selected: 5,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    };
    await page({
      "GET /api/downloads/requests": () => Response.json([ready]),
      [`GET /api/downloads/requests/${REQUEST}`]: () =>
        Response.json(
          request({
            url: LIST,
            state: "choosing",
            kind: "playlist",
            title: "Alps 2026",
            errorKind: null,
          }),
        ),
    });
    const section = await screen.findByRole("region", { name: "Ready to pick" });
    leadsTo(await open("Alps 2026"), LIST);
    within(section).getByRole("button", { name: "Pick from Alps 2026" }).click();
    expect(await screen.findByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Ready to pick" })).toBeNull();
    leadsTo(await open("Alps 2026"), LIST);
  });

  it("is on a playlist still downloading", async () => {
    const batch = {
      id: REQUEST,
      url: LIST,
      title: "Alps 2026",
      kind: "playlist",
      waiting: 4,
      done: 1,
      failed: 0,
    };
    await page({ "GET /api/downloads/batches": () => Response.json([batch]) });
    leadsTo(await open("Alps 2026"), LIST);
  });

  it("is on a broadcast waited for", async () => {
    const live = request({
      url: "https://kick.com/somebody",
      state: "waiting",
      kind: "video",
      title: "Just chatting",
      errorKind: null,
    });
    await page({ "GET /api/downloads/broadcasts": () => Response.json([live]) });
    leadsTo(await open("Just chatting"), "https://kick.com/somebody");
  });
});
