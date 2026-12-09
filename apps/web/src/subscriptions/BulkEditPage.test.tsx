import type { SubscriptionFilters } from "@uroboros/contract";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it } from "vitest";

import { Toaster } from "@/components/ui/sonner";

import { fakeApi, type Handler } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";
import { subscriptionFixture } from "@/test/subscriptions";

import { BulkEditPage } from "./BulkEditPage";

const A = "0190a3f2-7c1e-7000-8000-00000000000a";
const B = "0190a3f2-7c1e-7000-8000-00000000000b";
const PROFILE = "0190a3f2-7c1e-7000-8000-000000000001";

const filters = (over: Partial<SubscriptionFilters>): SubscriptionFilters => ({
  titleInclude: null,
  titleExclude: null,
  minDuration: 60,
  maxDuration: null,
  uploadedAfter: null,
  excludeShorts: false,
  excludeLive: false,
  ...over,
});
const alpha = subscriptionFixture({
  id: A,
  title: "Alpha",
  notify: true,
  filters: filters({ titleInclude: "dragon" }),
  retention: { keepLast: 20, deleteWatchedAfterDays: null },
});
const beta = subscriptionFixture({
  id: B,
  title: "Beta",
  kind: "playlist",
  notify: false,
  filters: filters({ maxDuration: 600 }),
});

const profiles = [
  {
    id: PROFILE,
    name: "Best up to 1080p (MP4)",
    format: "b",
    mergeFormat: null,
    videoCodec: null,
    audioOnly: false,
    audioFormat: null,
    extraArgs: [],
    subtitles: { enabled: true, languages: ["en"], automatic: true },
    builtIn: true,
    isDefault: true,
    revision: "r",
  },
];

function api(routes: Record<string, Handler> = {}) {
  return fakeApi({
    "GET /api/info": () =>
      Response.json({ name: "uroboros", version: "0", publicBaseUrl: null, websub: false }),
    "GET /api/format-profiles": () => Response.json(profiles),
    "GET /api/subscriptions": () => Response.json([alpha, beta]),
    ...routes,
  });
}

const field = (name: string) => screen.getByRole("textbox", { name });

/** The page for `ids`, with the toasts it raises. */
const page = (ids: string[]) =>
  renderInRouter(
    <>
      <BulkEditPage ids={ids} />
      <Toaster />
    </>,
  );

afterEach(() => {
  // Sonner replays toasts still showing to the next test's Toaster.
  toast.dismiss();
});

describe("BulkEditPage", () => {
  it("shows what they share, and Mixed where they differ", async () => {
    api();
    await page([A, B]);
    expect(
      await screen.findByRole("heading", { name: "Edit 2 subscriptions" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Alpha, Beta")).toBeInTheDocument();
    expect(field("Title must match")).toHaveValue("");
    expect(field("Title must match")).toHaveAttribute("placeholder", "Mixed");
    expect(screen.getByRole("spinbutton", { name: "At least (minutes)" })).toHaveValue(1);
    expect(screen.getByRole("spinbutton", { name: "Keep only the newest" })).toHaveAttribute(
      "placeholder",
      "Mixed",
    );
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Format" })).toHaveValue(PROFILE);
    });
    expect(screen.getByRole("switch", { name: "Notify me about new videos" })).not.toBeChecked();
    // A box that says "Mixed" itself has its note spoken only; a switch, which can't, shows it.
    const noteBy = (control: HTMLElement) =>
      within(control.closest(".content-start") as HTMLElement).getByText(/^Mixed/);
    expect(noteBy(field("Title must match"))).toHaveClass("sr-only");
    expect(
      noteBy(screen.getByRole("switch", { name: "Notify me about new videos" })),
    ).not.toHaveClass("sr-only");
    // The tabs are each subscription's own.
    expect(screen.queryByRole("group", { name: "Tabs" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save 2 subscriptions" })).toBeDisabled();
  });

  it("marks a change as one that will happen, and Reset takes it back", async () => {
    api();
    await page([A, B]);
    await userEvent.type(await screen.findByRole("textbox", { name: "Title must not match" }), "x");
    expect(screen.getByText("Will change")).toBeInTheDocument();
    expect(screen.getByText(/Will change: Title must not match/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Reset Title must not match" }));
    expect(screen.queryByText("Will change")).not.toBeInTheDocument();
    expect(field("Title must not match")).toHaveValue("");
    // Reset is gone with the change: focus goes back to the setting, not the top of the page.
    expect(field("Title must not match")).toHaveFocus();
  });

  it("saves each subscription with only what changed, then goes back to the list", async () => {
    const calls = api({
      "POST /api/subscriptions/bulk/edit": () => Response.json([alpha, beta]),
    });
    await page([A, B]);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Exclude live streams" }));
    await userEvent.click(screen.getByRole("button", { name: "Save 2 subscriptions" }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({
        items: [
          { id: A, patch: { filters: { ...alpha.filters, excludeLive: true } } },
          { id: B, patch: { filters: { ...beta.filters, excludeLive: true } } },
        ],
      });
    });
    expect(await screen.findByText("Saved 2 subscriptions.")).toBeInTheDocument();
  });

  it("keeps the changes when the server refuses them, and says why", async () => {
    api({
      "POST /api/subscriptions/bulk/edit": () =>
        Response.json(
          { code: "bad_request", message: "Beta: not a valid pattern" },
          { status: 400 },
        ),
    });
    await page([A, B]);
    await userEvent.type(await screen.findByRole("textbox", { name: "Title must not match" }), "(");
    await userEvent.click(screen.getByRole("button", { name: "Save 2 subscriptions" }));
    expect(await screen.findByText(/Beta: not a valid pattern/)).toBeInTheDocument();
    expect(field("Title must not match")).toHaveValue("(");
  });

  it("won't save a shortest length above one's own longest, and says whose", async () => {
    api();
    await page([A, B]);
    const least = await screen.findByRole("spinbutton", { name: "At least (minutes)" });
    await userEvent.clear(least);
    await userEvent.type(least, "20");
    expect(screen.getByRole("alert")).toHaveTextContent("Beta");
    expect(screen.getByRole("button", { name: "Save 2 subscriptions" })).toBeDisabled();
  });

  it("says when some are gone, and leaves them out", async () => {
    api({ "GET /api/subscriptions": () => Response.json([alpha]) });
    await page([A, B]);
    expect(await screen.findByText(/1 of them is gone/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Edit 1 subscription" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Subscriptions" })).toHaveAttribute(
      "href",
      "/subscriptions",
    );
  });

  it("has the way back when the list can't be had", async () => {
    api({
      "GET /api/subscriptions": () =>
        Response.json({ code: "internal", message: "boom" }, { status: 500 }),
    });
    await page([A]);
    expect(await screen.findByText("The server failed. Try again later.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Subscriptions" })).toHaveAttribute(
      "href",
      "/subscriptions",
    );
  });

  it("edits each subscription once, however often the link names it", async () => {
    const calls = api({ "POST /api/subscriptions/bulk/edit": () => Response.json([alpha, beta]) });
    await page([A, A, B]);
    expect(
      await screen.findByRole("heading", { name: "Edit 2 subscriptions" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/of them (is|are) gone/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "Exclude live streams" }));
    await userEvent.click(screen.getByRole("button", { name: "Save 2 subscriptions" }));
    await waitFor(() => {
      const body = calls.find((c) => c.method === "POST")?.body as { items: { id: string }[] };
      expect(body.items.map((i) => i.id)).toEqual([A, B]);
    });
  });

  it("keeps the changes when one of them went meanwhile, and saves the rest", async () => {
    let listed = [alpha, beta];
    const calls = api({
      "GET /api/subscriptions": () => Response.json(listed),
      "POST /api/subscriptions/bulk/edit": () => {
        // Beta was unsubscribed from on another device.
        listed = [alpha];
        return Response.json(
          { code: "not_found", message: "no such subscription" },
          { status: 404 },
        );
      },
    });
    await page([A, B]);
    await userEvent.type(await screen.findByRole("textbox", { name: "Title must not match" }), "x");
    await userEvent.click(screen.getByRole("button", { name: "Save 2 subscriptions" }));
    expect(await screen.findByText(/1 of them is gone/)).toBeInTheDocument();
    expect(field("Title must not match")).toHaveValue("x");
    calls.length = 0;
    await userEvent.click(screen.getByRole("button", { name: "Save 1 subscription" }));
    await waitFor(() => {
      const body = calls.find((c) => c.method === "POST")?.body as { items: { id: string }[] };
      expect(body.items.map((i) => i.id)).toEqual([A]);
    });
  });
});
