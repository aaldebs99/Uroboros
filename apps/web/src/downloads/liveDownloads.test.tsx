import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, download, member, PID, T } from "@/test/downloadsPage";
import { renderWithQuery } from "@/test/render";

import { DownloadsPage } from "./DownloadsPage";
import { LiveEventsProvider } from "./LiveEvents";

/** Live links on the Downloads page (docs/downloads.md "Live links"). */

afterEach(() => {
  vi.unstubAllGlobals();
});

const waitingRequest = {
  id: "0190a3f2-7c1e-7000-8000-0000000000e9",
  url: "https://kick.com/somebody",
  profileId: PID,
  state: "waiting",
  kind: "video",
  title: "Just chatting",
  groups: [],
  errorKind: null,
  errorMessage: null,
  stderrTail: [],
  retryAt: null,
  selected: null,
  site: null,
  withCookies: false,
  createdAt: T,
};

describe("a live link on the Downloads page", () => {
  it("shows a live recording's size so far, and Stop keeps what it has", async () => {
    const recording = download({
      progress: {
        phase: "recording",
        percent: null,
        downloadedBytes: 2.4 * 1024 ** 3,
        totalBytes: null,
        speed: null,
        eta: null,
      },
    });
    const calls = api({
      "GET /api/downloads": () => Response.json([recording]),
      [`POST /api/downloads/${recording.id}/stop`]: () => new Response(null, { status: 204 }),
    });
    renderWithQuery(
      <LiveEventsProvider>
        <DownloadsPage me={member} requestId={null} />
      </LiveEventsProvider>,
    );
    expect(await screen.findByText("Recording")).toBeInTheDocument();
    expect(screen.getByText("2.4 GB so far")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Stop recording, keeping it" }));
    await waitFor(() => {
      expect(calls.some((c) => c.path === `/api/downloads/${recording.id}/stop`)).toBe(true);
    });
  });

  it("offers no Stop for a download that isn't recording", async () => {
    api({ "GET /api/downloads": () => Response.json([download()]) });
    renderWithQuery(
      <LiveEventsProvider>
        <DownloadsPage me={member} requestId={null} />
      </LiveEventsProvider>,
    );
    expect(await screen.findByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop recording, keeping it" })).toBeNull();
  });

  it("says when a failed recording waits for its broadcast to end", async () => {
    const held = download({ state: "queued", endWaitSince: T, errorKind: "network" });
    api({ "GET /api/downloads": () => Response.json([held]) });
    renderWithQuery(
      <LiveEventsProvider>
        <DownloadsPage me={member} requestId={null} />
      </LiveEventsProvider>,
    );
    expect(await screen.findByText("Waiting for its end")).toBeInTheDocument();
    expect(
      screen.getByText("The recording stopped. It downloads from the VOD once the broadcast ends."),
    ).toBeInTheDocument();
  });

  it("lists live links waiting for their broadcasts to end, and Discard stops waiting", async () => {
    const waiting = waitingRequest;
    const calls = api({
      "GET /api/downloads/broadcasts": () => Response.json([waiting]),
      [`DELETE /api/downloads/requests/${waiting.id}`]: () => new Response(null, { status: 204 }),
    });
    renderWithQuery(
      <LiveEventsProvider>
        <DownloadsPage me={member} requestId={null} />
      </LiveEventsProvider>,
    );
    const section = await screen.findByRole("region", { name: "Waiting for broadcasts to end" });
    expect(within(section).getByText("Just chatting")).toBeInTheDocument();
    await userEvent.click(
      within(section).getByRole("button", { name: "Stop waiting for Just chatting" }),
    );
    await waitFor(() => {
      expect(
        calls.some(
          (c) => c.method === "DELETE" && c.path === `/api/downloads/requests/${waiting.id}`,
        ),
      ).toBe(true);
    });
  });
});
