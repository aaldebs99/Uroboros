import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  DEFAULT_SPONSORBLOCK,
  DEFAULT_SPONSORBLOCK_COLORS,
  DEFAULT_TWITCH_ADS,
} from "@uroboros/contract";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeApi } from "@/test/fakeApi";
import { renderWithQuery } from "@/test/render";

import { AppPreferences } from "./AppPreferences";

/** Settings › Preferences: the theme and size on this device, the mini player on the account. */

afterEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove("dark");
  document.documentElement.style.removeProperty("--ui-scale");
  vi.unstubAllGlobals();
});

function server() {
  let now = {
    sponsorBlock: DEFAULT_SPONSORBLOCK,
    sponsorBlockColors: DEFAULT_SPONSORBLOCK_COLORS,
    twitchAds: DEFAULT_TWITCH_ADS,
    miniPlayer: true,
  };
  return fakeApi({
    "GET /api/me/preferences": () => Response.json(now),
    "PATCH /api/me/preferences": (init) => {
      now = { ...now, ...(JSON.parse(init?.body as string) as object) };
      return Response.json(now);
    },
  });
}

describe("Settings › Preferences", () => {
  it("picks a size, which sets the UI scale and is remembered", async () => {
    server();
    renderWithQuery(<AppPreferences />);
    expect(screen.getByLabelText("Size")).toHaveValue("1");
    await userEvent.selectOptions(screen.getByLabelText("Size"), "125%");
    expect(localStorage.getItem("uroboros-ui-scale")).toBe("1.25");
    expect(document.documentElement.style.getPropertyValue("--ui-scale")).toBe("1.25");
  });

  it("picks a theme, or the device's again", async () => {
    server();
    renderWithQuery(<AppPreferences />);
    const theme = screen.getByLabelText("Appearance");
    expect(theme).toHaveValue("system");
    await userEvent.selectOptions(theme, "Dark");
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("uroboros-theme")).toBe("dark");
    await userEvent.selectOptions(theme, "Device theme");
    expect(localStorage.getItem("uroboros-theme")).toBeNull();
  });

  it("turns the mini player off for the account", async () => {
    const calls = server();
    renderWithQuery(<AppPreferences />);
    const mini = await screen.findByRole("switch", { name: "Mini player" });
    await waitFor(() => {
      expect(mini).toBeChecked();
    });
    await userEvent.click(mini);
    await waitFor(() => {
      expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ miniPlayer: false });
    });
    expect(mini).not.toBeChecked();
  });
});
