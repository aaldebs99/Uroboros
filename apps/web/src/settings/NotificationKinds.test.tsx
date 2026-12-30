import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NotificationPrefs, NotificationPrefsPatch } from "@uroboros/contract";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useActiveDownloads } from "@/api/downloads";
import { Toaster } from "@/components/ui/sonner";
import { fakeApi } from "@/test/fakeApi";
import { notificationPrefs } from "@/test/notificationPrefs";
import { renderWithQuery } from "@/test/render";

import { NotificationKinds } from "./NotificationKinds";

afterEach(() => {
  vi.unstubAllGlobals();
  toast.dismiss();
});

/** Something on the page that follows the active downloads, as the shell does. */
function Active() {
  useActiveDownloads();
  return null;
}

const URL_PATH = "/api/me/notifications";
const tick = (name: string) => screen.getByRole("checkbox", { name });
/** The tick once the choices are in: until then every one is disabled. */
async function loaded(name: string) {
  await waitFor(() => {
    expect(tick(name)).toBeEnabled();
  });
  return tick(name);
}

/** A server that keeps what it is sent; `answer` may hold a save up, or refuse it. */
function server(
  start: NotificationPrefs = notificationPrefs(),
  answer: (saves: number) => Promise<Response | null> = () => Promise.resolve(null),
) {
  const state = { saved: start, saves: 0 };
  const calls = fakeApi({
    "GET /api/downloads": () => Response.json([]),
    [`GET ${URL_PATH}`]: () => Response.json(state.saved),
    [`PATCH ${URL_PATH}`]: async (init) => {
      const refused = await answer(++state.saves);
      if (refused !== null) return refused;
      const patch = NotificationPrefsPatch.parse(JSON.parse(init?.body as string));
      state.saved = NotificationPrefs.parse({
        bell: { ...state.saved.bell, ...patch.bell },
        push: { ...state.saved.push, ...patch.push },
        toast: { ...state.saved.toast, ...patch.toast },
      });
      return Response.json(state.saved);
    },
  });
  return { state, calls };
}

describe("NotificationKinds", () => {
  it("lists every kind in its group, each with Bell and Push, but Rate limits with Bell alone", async () => {
    server();
    renderWithQuery(<NotificationKinds />);
    await loaded("Downloads: Finished downloads, Bell");
    const groups = {
      Downloads: [
        "Finished downloads",
        "Failed downloads",
        "Copies and clips",
        "Large downloads",
        "Live recordings",
      ],
      Subscriptions: ["New videos", "Failing checks"],
      "Stream channels": ["Going live", "Failing checks"],
      People: ["Shared with you", "Groups"],
    };
    for (const [group, rows] of Object.entries(groups)) {
      const section = within(screen.getByRole("region", { name: group }));
      for (const row of rows) {
        expect(section.getByRole("checkbox", { name: `${group}: ${row}, Bell` })).toBeChecked();
        expect(section.getByRole("checkbox", { name: `${group}: ${row}, Push` })).toBeChecked();
      }
    }
    expect(tick("Downloads: Rate limits, Bell")).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Downloads: Rate limits, Push" })).toBeNull();
    // What asks something has a toast too, and one is nothing but that.
    expect(tick("Downloads: Large downloads, Toast")).toBeChecked();
    expect(tick("Downloads: Using your cookies, Toast")).toBeChecked();
    expect(
      screen.queryByRole("checkbox", { name: "Downloads: Using your cookies, Bell" }),
    ).toBeNull();
    // Every kind there is: twelve in the bell, eleven pushed, two a toast.
    expect(screen.getAllByRole("checkbox")).toHaveLength(25);
  });

  it("shows what is turned off", async () => {
    server(notificationPrefs({ bell: ["live"], push: ["finished"] }));
    renderWithQuery(<NotificationKinds />);
    expect(await loaded("Downloads: Finished downloads, Push")).not.toBeChecked();
    expect(tick("Downloads: Finished downloads, Bell")).toBeChecked();
    expect(tick("Stream channels: Going live, Bell")).not.toBeChecked();
    expect(tick("Stream channels: Going live, Push")).toBeChecked();
  });

  it("saves one tick at once, leaving the others", async () => {
    const { state } = server(notificationPrefs({ push: ["groups"] }));
    renderWithQuery(<NotificationKinds />);
    await userEvent.click(await loaded("Downloads: Large downloads, Push"));
    expect(tick("Downloads: Large downloads, Push")).not.toBeChecked();
    await waitFor(() => {
      expect(state.saved).toEqual(notificationPrefs({ push: ["groups", "large_downloads"] }));
    });
    expect(tick("Downloads: Large downloads, Bell")).toBeChecked();
  });

  it("saves only its own tick, and shows what another device chose meanwhile", async () => {
    const { state, calls } = server();
    renderWithQuery(<NotificationKinds />);
    await loaded("People: Groups, Bell");
    // Turned off on the person's phone, which this page hasn't heard of.
    state.saved = notificationPrefs({ push: ["finished"] });
    await userEvent.click(tick("People: Groups, Bell"));
    await waitFor(() => {
      expect(state.saved).toEqual(notificationPrefs({ bell: ["groups"], push: ["finished"] }));
    });
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ bell: { groups: false } });
    await waitFor(() => {
      expect(tick("Downloads: Finished downloads, Push")).not.toBeChecked();
    });
  });

  it("offers to try again when the choices can't be read", async () => {
    let up = false;
    fakeApi({
      [`GET ${URL_PATH}`]: () =>
        up
          ? Response.json(notificationPrefs())
          : // The three switches of a server on the release before, while it is being updated.
            Response.json({ downloads: true, shares: true, groups: true }),
    });
    renderWithQuery(<NotificationKinds />);
    const retry = await screen.findByRole("button", { name: "Retry" });
    up = true;
    await userEvent.click(retry);
    await loaded("People: Groups, Bell");
  });

  it("turns a toast off, and has the list of downloads asked again so it goes", async () => {
    const { state, calls } = server();
    renderWithQuery(
      <>
        <Active />
        <NotificationKinds />
      </>,
    );
    const lists = () => calls.filter((c) => c.path === "/api/downloads").length;
    await userEvent.click(await loaded("Downloads: Large downloads, Toast"));
    await waitFor(() => {
      expect(state.saved).toEqual(notificationPrefs({ toast: ["large_downloads"] }));
    });
    await waitFor(() => {
      expect(lists()).toBe(2);
    });
  });

  it("ticks by its word too, as a label", async () => {
    const { state } = server();
    renderWithQuery(<NotificationKinds />);
    await loaded("People: Groups, Bell");
    const word = within(screen.getByRole("region", { name: "People" })).getAllByText("Bell")[1];
    await userEvent.click(word as HTMLElement);
    await waitFor(() => {
      expect(state.saved).toEqual(notificationPrefs({ bell: ["groups"] }));
    });
  });

  it("keeps every one of several quick ticks, while the first still saves", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((done) => {
      release = done;
    });
    const { state } = server(notificationPrefs(), async (saves) => {
      if (saves === 1) await held;
      return null;
    });
    renderWithQuery(<NotificationKinds />);
    await loaded("People: Groups, Bell");
    const names = [
      "People: Groups, Bell",
      "People: Groups, Push",
      "Downloads: Copies and clips, Bell",
    ];
    for (const name of names) fireEvent.click(tick(name));
    await waitFor(() => {
      for (const name of names) expect(tick(name)).not.toBeChecked();
    });
    release();
    await waitFor(() => {
      expect(state.saves).toBe(3);
    });
    const all = notificationPrefs({ bell: ["groups", "copies"], push: ["groups"] });
    await waitFor(() => {
      expect(state.saved).toEqual(all);
    });
    for (const name of names) expect(tick(name)).not.toBeChecked();
  });

  it("puts back a tick that couldn't be saved, and says so, keeping one that was", async () => {
    const { state } = server(notificationPrefs(), (saves) =>
      Promise.resolve(
        saves === 1
          ? Response.json({ code: "internal", message: "Database is away" }, { status: 500 })
          : null,
      ),
    );
    renderWithQuery(
      <>
        <NotificationKinds />
        <Toaster />
      </>,
    );
    await loaded("People: Groups, Bell");
    fireEvent.click(tick("People: Groups, Bell"));
    fireEvent.click(tick("People: Groups, Push"));
    expect(await screen.findByText(/Could not save/)).toBeInTheDocument();
    await waitFor(() => {
      expect(state.saved).toEqual(notificationPrefs({ push: ["groups"] }));
    });
    expect(tick("People: Groups, Bell")).toBeChecked();
    expect(tick("People: Groups, Push")).not.toBeChecked();
  });
});
