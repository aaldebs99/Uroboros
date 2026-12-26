import { screen, waitFor } from "@testing-library/react";
import {
  DEFAULT_SPONSORBLOCK,
  DEFAULT_SPONSORBLOCK_COLORS,
  DEFAULT_TWITCH_ADS,
} from "@uroboros/contract";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeApi } from "@/test/fakeApi";
import { entryFixture } from "@/test/libraryEntry";
import { renderInRouter, renderWithQuery } from "@/test/render";

import { SharedTile } from "../sharing/SharedTile";
import { VideoThumbnail } from "./VideoTile";

afterEach(() => {
  vi.unstubAllGlobals();
});

const prefs = (colors = DEFAULT_SPONSORBLOCK_COLORS) => ({
  sponsorBlock: DEFAULT_SPONSORBLOCK,
  sponsorBlockColors: colors,
  twitchAds: DEFAULT_TWITCH_ADS,
});

describe("a thumbnail's SponsorBlock label (docs/automation.md#sponsorblock)", () => {
  it("names the whole-video label in the person's color for it, in the top-left corner", async () => {
    fakeApi({
      "GET /api/me/preferences": () =>
        Response.json(prefs({ ...DEFAULT_SPONSORBLOCK_COLORS, sponsor: "#112233" })),
    });
    renderWithQuery(<VideoThumbnail entry={entryFixture({ sponsorLabel: "sponsor" })} />);
    const badge = (await screen.findByText("Sponsor")).closest("[data-sponsor-label]");
    expect(badge).toHaveClass("top-1.5", "left-1.5");
    await waitFor(() => {
      expect(badge).toHaveStyle({ backgroundColor: "#112233", color: "#ffffff" });
    });
  });

  it("names each of the three labels", () => {
    fakeApi({ "GET /api/me/preferences": () => Response.json(prefs()) });
    for (const [label, name] of [
      ["selfpromo", "Self-promotion"],
      ["exclusive_access", "Exclusive access"],
    ] as const) {
      const { unmount } = renderWithQuery(
        <VideoThumbnail entry={entryFixture({ sponsorLabel: label })} />,
      );
      expect(screen.getByText(name)).toBeInTheDocument();
      unmount();
    }
  });

  it("is SponsorBlock's own color until the person's have loaded", () => {
    fakeApi({});
    renderWithQuery(<VideoThumbnail entry={entryFixture({ sponsorLabel: "selfpromo" })} />);
    expect(screen.getByText("Self-promotion").closest("[data-sponsor-label]")).toHaveStyle({
      backgroundColor: "#ffff00",
      color: "#000000",
    });
  });

  it("shows nothing on a video SponsorBlock doesn't label, and asks for no colors", () => {
    const calls = fakeApi({});
    renderWithQuery(<VideoThumbnail entry={entryFixture()} />);
    expect(document.querySelector("[data-sponsor-label]")).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe("a shared tile's SponsorBlock label", () => {
  const share = {
    shareId: "0190a3f2-7c1e-7000-8000-0000000000e1",
    kind: "entry" as const,
    id: "0190a3f2-7c1e-7000-8000-0000000000e2",
    title: "Unboxing",
    thumbnailUrl: null,
    previewUrl: null,
    hasVideo: false,
    count: null,
    owner: "Alice",
    sharedAt: "2026-12-01T00:00:00.000Z",
    expiresAt: null,
  };

  it("names a shared video's whole-video label on its thumbnail", async () => {
    fakeApi({ "GET /api/me/preferences": () => Response.json(prefs()) });
    await renderInRouter(
      <ul>
        <SharedTile share={{ ...share, sponsorLabel: "exclusive_access" }} />
      </ul>,
    );
    expect(await screen.findByText("Exclusive access")).toBeInTheDocument();
  });

  it("shows none on one SponsorBlock doesn't label", async () => {
    fakeApi({});
    await renderInRouter(
      <ul>
        <SharedTile share={{ ...share, sponsorLabel: null }} />
      </ul>,
    );
    expect(await screen.findByText("Unboxing")).toBeInTheDocument();
    expect(document.querySelector("[data-sponsor-label]")).toBeNull();
  });
});
