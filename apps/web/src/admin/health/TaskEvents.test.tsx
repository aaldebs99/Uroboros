import type { TaskEvent, TaskEventsPage } from "@uroboros/contract";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeApi } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";

import { runTime } from "./format";
import { TaskEvents } from "./TaskEvents";

const id = (n: number) => `0190a3f2-7c1e-7000-8000-${String(n).padStart(12, "0")}`;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const event = (n: number, over: Partial<TaskEvent> = {}): TaskEvent => ({
  id: id(n),
  at: ago(n * 60_000),
  task: "storage_cleanup",
  outcome: "nothing",
  summary: "Nothing to clean up",
  detail: null,
  durationMs: 420,
  person: null,
  subject: null,
  subscriptionId: null,
  video: null,
  ...over,
});

const check = event(1, {
  task: "subscription_check",
  outcome: "did_something",
  summary: "Listed 30 videos: 2 queued",
  durationMs: 12_400,
  person: { id: id(50), name: "Ann" },
  subject: "Blender",
  subscriptionId: id(60),
});
const failed = event(2, {
  task: "channel_check",
  outcome: "failed",
  summary: "The live check failed",
  detail: "ERROR: [twitch:stream] somebody: private",
  person: { id: id(51), name: "Bob" },
  subject: "Bob's channel",
});
const recheck = event(3, {
  task: "sponsorblock_recheck",
  summary: "SponsorBlock's segments are unchanged",
  video: { title: "Big Buck Bunny", entryId: id(70) },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The Events section, the API answering each page with `pages` by the query it asked. */
async function shown(answer: (url: URL) => TaskEventsPage) {
  const calls = fakeApi({ "GET /api/admin/task-events": (_, url) => Response.json(answer(url)) });
  await renderInRouter(<TaskEvents />);
  return calls;
}

describe("Admin › Health's Events", () => {
  it("lists each run: when, the task, how it went, what it did, whose, and how long", async () => {
    await shown(() => ({ events: [check, failed, recheck], nextCursor: null }));
    const table = within(await screen.findByRole("table", { name: "Events" }));
    const rows = table.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    const first = within(rows[0] as HTMLElement);
    expect(first.getByText("Subscription check")).toBeInTheDocument();
    expect(first.getByText("Did something")).toBeInTheDocument();
    expect(first.getByText("Listed 30 videos: 2 queued")).toBeInTheDocument();
    expect(first.getByText("Ann")).toBeInTheDocument();
    expect(first.getByRole("link", { name: "Blender" })).toHaveAttribute(
      "href",
      `/subscriptions/${id(60)}`,
    );
    expect(first.getByText("12 s")).toBeInTheDocument();
    const second = within(rows[1] as HTMLElement);
    expect(second.getByText("Failed")).toBeInTheDocument();
    expect(second.getByText("ERROR: [twitch:stream] somebody: private")).toBeInTheDocument();
    // Not the viewer's own subscription: named, not linked.
    expect(second.getByText("Bob's channel").closest("a")).toBeNull();
    const third = within(rows[2] as HTMLElement);
    expect(third.getByRole("link", { name: "Big Buck Bunny" })).toHaveAttribute(
      "href",
      `/library/${id(70)}`,
    );
    expect(third.getByText("The server")).toBeInTheDocument();
  });

  it("asks again for the task and outcome picked", async () => {
    const calls = await shown((url) => ({
      events: url.searchParams.get("task") === "websub" ? [] : [check],
      nextCursor: null,
    }));
    await screen.findByRole("table", { name: "Events" });
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText("Task"), "YouTube push");
    await user.selectOptions(screen.getByLabelText("Outcome"), "Failed");
    expect(await screen.findByText("No runs like that in the past week.")).toBeInTheDocument();
    expect(calls.at(-1)?.path).toBe("/api/admin/task-events");
    const urls = (vi.mocked(fetch).mock.calls as [string][]).map(([u]) => u);
    expect(urls.at(-1)).toBe("/api/admin/task-events?task=websub&outcome=failed");
  });

  it("shows older runs a page at a time", async () => {
    await shown((url) =>
      url.searchParams.get("cursor") === "c1"
        ? { events: [recheck], nextCursor: null }
        : { events: [check, failed], nextCursor: "c1" },
    );
    await screen.findByRole("table", { name: "Events" });
    await userEvent.setup().click(screen.getByRole("button", { name: "Show older" }));
    await waitFor(() => {
      expect(screen.getAllByRole("row")).toHaveLength(4);
    });
    expect(screen.queryByRole("button", { name: "Show older" })).not.toBeInTheDocument();
  });

  it("keeps what it read, and says so, when a page fails", async () => {
    fakeApi({
      "GET /api/admin/task-events": (_, url) =>
        url.searchParams.get("cursor") === "c1"
          ? Response.json({ code: "internal", message: "the server failed" }, { status: 500 })
          : Response.json({ events: [check, failed], nextCursor: "c1" }),
    });
    await renderInRouter(<TaskEvents />);
    await screen.findByRole("table", { name: "Events" });
    await userEvent.setup().click(screen.getByRole("button", { name: "Show older" }));
    expect(await screen.findByRole("status")).toHaveTextContent(/^Couldn't refresh: /);
    expect(screen.getAllByRole("row")).toHaveLength(3);
  });

  it("says how long a run took, however short", () => {
    expect([40, 420, 9_970, 12_400, 59_700, 185_000].map(runTime)).toEqual([
      "under 0.1 s",
      "0.4 s",
      "10 s",
      "12 s",
      "1 min",
      "3 min",
    ]);
  });

  it("offers only the tasks that run today", async () => {
    await shown(() => ({ events: [], nextCursor: null }));
    const options = within(screen.getByLabelText("Task"))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual([
      "Every task",
      "Subscription check",
      "Stream channel check",
      "SponsorBlock re-check",
      "Automatic refetch",
      "Storage cleanup",
      "Keep-last",
      "YouTube push",
    ]);
  });
});
