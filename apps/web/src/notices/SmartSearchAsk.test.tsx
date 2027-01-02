import { focusManager } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeApi } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";

import { AskToasts } from "./AskToasts";

const me = (role: "admin" | "member") => ({
  id: "0190a3f2-7c1e-7000-8000-000000000001",
  displayName: "Root",
  email: null,
  role,
  method: "local",
  isBootstrap: false,
});

afterEach(() => {
  focusManager.setFocused(undefined);
  localStorage.clear();
});

async function app(given: string, role: "admin" | "member" = "admin", path = "/") {
  let state = given;
  const calls = fakeApi({
    "GET /api/me": () => Response.json(me(role)),
    "GET /api/downloads": () => Response.json([]),
    "GET /api/admin/smart-search": () =>
      Response.json({
        state,
        model: "base",
        extension: { installed: null, offered: null, tooOld: false, updatable: false },
        videosRead: 0,
        videosWithStills: 3,
      }),
  });
  const view = await renderInRouter(<AskToasts />, path);
  await waitFor(() => {
    expect(calls.some((c) => c.path === "/api/downloads")).toBe(true);
  });
  const times = () => calls.filter((c) => c.path === "/api/admin/smart-search").length;
  const asked = () => times() > 0;
  /** The server says `next` from now on, and the window comes back to the front. */
  const becomes = async (next: string) => {
    state = next;
    const before = times();
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => {
      expect(times()).toBeGreaterThan(before);
    });
  };
  return { ...view, asked, times, becomes };
}
const TITLE = "Smart search can't run yet";

describe("the toast about smart search", () => {
  it("tells an admin the extension is missing, with a link to what to do", async () => {
    await app("no_extension");
    expect(await screen.findByText(TITLE)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "How to fix it" });
    expect(link).toHaveAttribute(
      "href",
      expect.stringContaining("docs/smart-search.md#the-extension"),
    );
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("stays away once dismissed in this browser, and comes back if it breaks again", async () => {
    const first = await app("no_extension");
    await userEvent.click(await screen.findByRole("button", { name: /^Dismiss/ }));
    expect(screen.queryByText(TITLE)).toBeNull();
    first.unmount();

    const second = await app("no_extension");
    await waitFor(() => {
      expect(second.asked()).toBe(true);
    });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.queryByText(TITLE)).toBeNull();
    second.unmount();

    // It ran for a while: the next time it can't is news.
    const third = await app("on");
    await waitFor(() => {
      expect(localStorage.length).toBe(0);
    });
    third.unmount();
    await app("no_extension");
    expect(await screen.findByText(TITLE)).toBeInTheDocument();
  });

  it("comes back in a tab left open, too, when it breaks again", async () => {
    const { becomes } = await app("no_extension");
    await userEvent.click(await screen.findByRole("button", { name: /^Dismiss/ }));
    await becomes("on");
    await waitFor(() => {
      expect(localStorage.length).toBe(0);
    });
    await becomes("no_extension");
    expect(await screen.findByText(TITLE)).toBeInTheDocument();
  });

  it("asks again only while it can't run: how far the reading is, Health follows", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const reading = await app("on");
      await waitFor(() => {
        expect(reading.asked()).toBe(true);
      });
      await act(() => vi.advanceTimersByTimeAsync(25_000));
      expect(reading.times()).toBe(1);
      reading.unmount();
      const missing = await app("no_extension");
      await screen.findByText(TITLE);
      await act(() => vi.advanceTimersByTimeAsync(25_000));
      expect(missing.times()).toBeGreaterThan(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves it to Admin › Health while that shows", async () => {
    const { asked } = await app("no_extension", "admin", "/admin/health");
    await waitFor(() => {
      expect(asked()).toBe(true);
    });
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it("asks nothing for a member, who can't do anything about it", async () => {
    const { asked } = await app("no_extension", "member");
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(asked()).toBe(false);
    expect(screen.queryByText(TITLE)).toBeNull();
  });
});
