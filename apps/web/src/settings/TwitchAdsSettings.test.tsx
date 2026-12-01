import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  DEFAULT_SPONSORBLOCK,
  DEFAULT_SPONSORBLOCK_COLORS,
  DEFAULT_TWITCH_ADS,
} from "@uroboros/contract";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import { fakeApi } from "@/test/fakeApi";
import { renderWithQuery } from "@/test/render";

import { TwitchAdsSettings } from "./TwitchAdsSettings";

/** Settings › Twitch ads (docs/streams.md "Twitch ads"): skipping them, and through which proxies. */

afterEach(() => {
  vi.unstubAllGlobals();
  toast.dismiss();
});

const prefs = {
  sponsorBlock: DEFAULT_SPONSORBLOCK,
  sponsorBlockColors: DEFAULT_SPONSORBLOCK_COLORS,
  twitchAds: DEFAULT_TWITCH_ADS,
};
const DEFAULTS = ["chromium.api.cdn-perfprod.com:2023", "firefox.api.cdn-perfprod.com:2023"];

/** A server that keeps each patch and answers the preferences as they now are. */
function server(start: typeof prefs.twitchAds = DEFAULT_TWITCH_ADS) {
  let now = { ...prefs, twitchAds: start };
  return fakeApi({
    "GET /api/me/preferences": () => Response.json(now),
    "PATCH /api/me/preferences": (init) => {
      now = { ...now, ...(JSON.parse(init?.body as string) as object) };
      return Response.json(now);
    },
  });
}

const patches = (calls: { method: string; body?: unknown }[]) =>
  calls.filter((c) => c.method === "PATCH").map((c) => c.body);

describe("Settings › Twitch ads", () => {
  it("skips them through TTV LOL PRO's proxies until changed", async () => {
    server();
    renderWithQuery(<TwitchAdsSettings />);
    const skip = await screen.findByRole("switch", { name: "Skip Twitch ads" });
    await waitFor(() => {
      expect(skip).toBeChecked();
    });
    expect(screen.getByLabelText("Proxy servers")).toHaveValue(DEFAULTS.join("\n"));
    // Nothing to reset.
    expect(screen.getByRole("button", { name: "Reset to defaults" })).toBeDisabled();
  });

  it("turns skipping off at once, keeping the proxies", async () => {
    const calls = server();
    renderWithQuery(<TwitchAdsSettings />);
    const skip = await screen.findByRole("switch", { name: "Skip Twitch ads" });
    await waitFor(() => {
      expect(skip).toBeEnabled();
    });
    await userEvent.click(skip);
    await waitFor(() => {
      expect(patches(calls)).toEqual([{ twitchAds: { skip: false, proxies: DEFAULTS } }]);
    });
    expect(screen.getByRole("switch", { name: "Skip Twitch ads" })).not.toBeChecked();
  });

  it("turns skipping back on through the default proxies when the list is empty", async () => {
    const calls = server({ skip: false, proxies: [] });
    renderWithQuery(<TwitchAdsSettings />);
    const skip = await screen.findByRole("switch", { name: "Skip Twitch ads" });
    await waitFor(() => {
      expect(skip).not.toBeChecked();
    });
    await userEvent.click(skip);
    await waitFor(() => {
      expect(patches(calls)).toEqual([{ twitchAds: { skip: true, proxies: DEFAULTS } }]);
    });
  });

  it("saves the proxies listed, one a line, blank lines left out", async () => {
    const calls = server();
    renderWithQuery(
      <>
        <TwitchAdsSettings />
        <Toaster />
      </>,
    );
    const list = await screen.findByLabelText("Proxy servers");
    await waitFor(() => {
      expect(list).toHaveValue(DEFAULTS.join("\n"));
    });
    await userEvent.clear(list);
    await userEvent.type(list, "mine.example:8080{Enter}{Enter}theirs.example:3128");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(patches(calls)).toEqual([
        { twitchAds: { skip: true, proxies: ["mine.example:8080", "theirs.example:3128"] } },
      ]);
    });
    expect(await screen.findByText("Saved your proxy servers.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset to defaults" })).toBeEnabled();
  });

  it("says which line isn't a proxy server, saving nothing", async () => {
    const calls = server();
    renderWithQuery(<TwitchAdsSettings />);
    const list = await screen.findByLabelText("Proxy servers");
    await waitFor(() => {
      expect(list).toHaveValue(DEFAULTS.join("\n"));
    });
    await userEvent.clear(list);
    await userEvent.type(list, "http://proxy.example:8080");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "http://proxy.example:8080 isn't a host:port",
    );
    expect(list).toHaveAttribute("aria-invalid", "true");
    expect(patches(calls)).toEqual([]);
  });

  it("won't skip through no proxies", async () => {
    const calls = server();
    renderWithQuery(<TwitchAdsSettings />);
    const list = await screen.findByLabelText("Proxy servers");
    await waitFor(() => {
      expect(list).toHaveValue(DEFAULTS.join("\n"));
    });
    await userEvent.clear(list);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Add a proxy server, or turn skipping off.",
    );
    expect(patches(calls)).toEqual([]);
  });

  it("resets skipping and the proxies after asking, dropping a list being typed", async () => {
    const calls = server({ skip: false, proxies: ["mine.example:8080"] });
    renderWithQuery(
      <>
        <TwitchAdsSettings />
        <Toaster />
      </>,
    );
    const list = await screen.findByLabelText("Proxy servers");
    await waitFor(() => {
      expect(list).toHaveValue("mine.example:8080");
    });
    await userEvent.type(list, "{Enter}half.typed");
    await userEvent.click(screen.getByRole("button", { name: "Reset to defaults" }));
    const ask = screen.getByRole("alertdialog", { name: "Reset Twitch ads?" });
    expect(within(ask).getByText(/TTV LOL PRO's two/)).toBeInTheDocument();
    await userEvent.click(within(ask).getByRole("button", { name: "Reset" }));
    expect(await screen.findByText("Reset Twitch ads.")).toBeInTheDocument();
    expect(patches(calls)).toEqual([{ twitchAds: { skip: true, proxies: DEFAULTS } }]);
    await waitFor(() => {
      expect(list).toHaveValue(DEFAULTS.join("\n"));
    });
    expect(screen.getByRole("switch", { name: "Skip Twitch ads" })).toBeChecked();
    expect(screen.queryByRole("button", { name: "Restore defaults" })).toBeNull();
  });
});
