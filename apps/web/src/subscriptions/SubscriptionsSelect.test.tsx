import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import { DESKTOP_QUERY } from "@/lib/media";
import { createAppRouter } from "@/router";
import { fakeApi, type Handler } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";
import { subscriptionFixture } from "@/test/subscriptions";

import { SubscriptionsPage } from "./SubscriptionsPage";

const A = "0190a3f2-7c1e-7000-8000-00000000000a";
const B = "0190a3f2-7c1e-7000-8000-00000000000b";
const C = "0190a3f2-7c1e-7000-8000-00000000000c";
const subs = [
  subscriptionFixture({ id: A, title: "Alpha" }),
  subscriptionFixture({ id: B, title: "Beta", enabled: false, nextCheckAt: null }),
  subscriptionFixture({ id: C, title: "Gamma" }),
];

function desktop() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === DESKTOP_QUERY,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  // Sonner replays toasts still showing to the next test's Toaster.
  toast.dismiss();
});

const api = (routes: Record<string, Handler> = {}) =>
  fakeApi({ "GET /api/subscriptions": () => Response.json(subs), ...routes });

const bar = () => screen.getByRole("group", { name: "Selected subscriptions" });

/** The list in select mode with `titles` ticked. */
async function pick(...titles: string[]) {
  await userEvent.click(await screen.findByRole("button", { name: "Select" }));
  for (const t of titles)
    await userEvent.click(screen.getByRole("checkbox", { name: `Select ${t}` }));
}

const posted = (calls: ReturnType<typeof fakeApi>, path: string) =>
  calls.find((c) => c.method === "POST" && c.path === path)?.body;

describe("selecting subscriptions", () => {
  it("ticks rows into the bar's count, and leaving brings the menus back", async () => {
    desktop();
    api();
    await renderInRouter(<SubscriptionsPage />);
    expect(await screen.findByText("3 subscriptions")).toBeInTheDocument();
    await pick("Alpha", "Gamma");
    expect(within(bar()).getByText("2 of 3 selected")).toBeInTheDocument();
    // A row is its checkbox now: no menu, no link away.
    expect(screen.queryByRole("button", { name: "Actions for Alpha" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Alpha" })).not.toBeInTheDocument();
    await userEvent.click(within(bar()).getByRole("button", { name: "Select all" }));
    expect(within(bar()).getByText("3 of 3 selected")).toBeInTheDocument();
    await userEvent.click(within(bar()).getByRole("button", { name: "Leave select mode" }));
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actions for Alpha" })).toBeInTheDocument();
  });

  it("pauses only the running ones and resumes only the paused", async () => {
    desktop();
    const calls = api({
      "POST /api/subscriptions/bulk/edit": () => Response.json(subs),
    });
    await renderInRouter(<SubscriptionsPage />);
    await pick("Alpha", "Beta");
    await userEvent.click(within(bar()).getByRole("button", { name: "Pause" }));
    await waitFor(() => {
      expect(posted(calls, "/api/subscriptions/bulk/edit")).toEqual({
        items: [{ id: A, patch: { enabled: false } }],
      });
    });
    calls.length = 0;
    await userEvent.click(within(bar()).getByRole("button", { name: "Resume" }));
    await waitFor(() => {
      expect(posted(calls, "/api/subscriptions/bulk/edit")).toEqual({
        items: [{ id: B, patch: { enabled: true } }],
      });
    });
  });

  it("checks the running ones now, leaving the paused out", async () => {
    desktop();
    const calls = api({
      "POST /api/subscriptions/bulk/check": () => Response.json([subs[0]], { status: 202 }),
    });
    await renderInRouter(<SubscriptionsPage />);
    await pick("Alpha", "Beta");
    await userEvent.click(within(bar()).getByRole("button", { name: "Check now" }));
    await waitFor(() => {
      expect(posted(calls, "/api/subscriptions/bulk/check")).toEqual({ ids: [A] });
    });
  });

  it("asks before unsubscribing from them all", async () => {
    desktop();
    const calls = api({
      "POST /api/subscriptions/bulk/delete": () => new Response(null, { status: 204 }),
    });
    await renderInRouter(
      <>
        <SubscriptionsPage />
        <Toaster />
      </>,
    );
    await pick("Alpha", "Gamma");
    await userEvent.click(within(bar()).getByRole("button", { name: "Unsubscribe" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Unsubscribe from 2 subscriptions?",
    });
    await userEvent.click(within(dialog).getByRole("button", { name: "Unsubscribe" }));
    await waitFor(() => {
      expect(posted(calls, "/api/subscriptions/bulk/delete")).toEqual({ ids: [A, C] });
    });
    expect(await screen.findByText("Unsubscribed from 2 subscriptions.")).toBeInTheDocument();
  });

  it("keeps the way out of select mode when the list drops to one", async () => {
    desktop();
    let listed = subs;
    api({
      "GET /api/subscriptions": () => Response.json(listed),
      "POST /api/subscriptions/bulk/edit": () => {
        // Meanwhile another device unsubscribed from all but one.
        listed = [subs[0] as (typeof subs)[number]];
        return Response.json(listed);
      },
    });
    await renderInRouter(<SubscriptionsPage />);
    await pick("Alpha");
    await userEvent.click(within(bar()).getByRole("button", { name: "Pause" }));
    await waitFor(() => {
      expect(screen.queryByText("Gamma")).not.toBeInTheDocument();
    });
    await userEvent.click(within(bar()).getByRole("button", { name: "Leave select mode" }));
    expect(screen.getByRole("button", { name: "Actions for Alpha" })).toBeInTheDocument();
  });

  it("keeps Edit on a phone, the others under More actions", async () => {
    api();
    await renderInRouter(<SubscriptionsPage />);
    await pick("Alpha");
    expect(within(bar()).getByRole("button", { name: "Edit" })).toBeEnabled();
    expect(within(bar()).queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    await userEvent.click(within(bar()).getByRole("button", { name: "More actions" }));
    const sheet = await screen.findByRole("dialog", { name: "More actions" });
    expect(within(sheet).getByRole("button", { name: "Pause" })).toBeInTheDocument();
    // Alpha is running: nothing to resume.
    expect(within(sheet).queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
  });

  it("edits the picked ones on a page of their own", async () => {
    desktop();
    fakeApi({
      "GET /api/info": () => Response.json({ name: "uroboros", version: "0", publicBaseUrl: null }),
      "GET /api/me": () =>
        Response.json({
          id: "0190a3f2-7c1e-7000-8000-000000000001",
          displayName: "Alice",
          email: null,
          role: "member",
          method: "local",
          isBootstrap: false,
        }),
      "GET /api/me/push": () =>
        Response.json({ enabled: false, publicKey: null, devices: [], maxDevices: 10 }),
      "GET /api/format-profiles": () => Response.json([]),
      "GET /api/subscriptions": () => Response.json(subs),
    });
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/subscriptions"] }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await pick("Gamma", "Alpha");
    await userEvent.click(within(bar()).getByRole("button", { name: "Edit" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/subscriptions/edit");
      // In the list's order, whatever order they were ticked in.
      expect(new URLSearchParams(router.state.location.searchStr).get("ids")).toBe(`${A},${C}`);
    });
    expect(
      await screen.findByRole("heading", { name: "Edit 2 subscriptions" }),
    ).toBeInTheDocument();
  });
});
