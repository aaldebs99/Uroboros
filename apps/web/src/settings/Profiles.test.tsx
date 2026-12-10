import type { FormatProfile } from "@uroboros/contract";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import { fakeApi } from "@/test/fakeApi";
import { renderWithQuery } from "@/test/render";

import { FormatProfiles } from "./Profiles";

const id = (n: number) => `0190a3f2-7c1e-7000-8000-${String(n).padStart(12, "0")}`;

const profile = (n: number, name: string, over: Partial<FormatProfile> = {}): FormatProfile => ({
  id: id(n),
  name,
  format: "bv*+ba/b",
  mergeFormat: null,
  videoCodec: null,
  audioOnly: false,
  audioFormat: null,
  extraArgs: [],
  subtitles: { enabled: true, languages: ["en"], automatic: true },
  builtIn: true,
  isDefault: false,
  revision: "r",
  ...over,
});

const BEST = profile(1, "Best available", {
  isDefault: true,
  videoCodec: "av1",
  mergeFormat: "mp4",
});
const AUDIO = profile(2, "Audio only (Opus)", {
  format: "ba[acodec=opus]/ba[audio_channels<=2]/ba/b",
  audioOnly: true,
  audioFormat: "opus",
});
const MINE = profile(3, "Mine 720p", { builtIn: false, format: "b[height<=720]" });

afterEach(() => {
  vi.unstubAllGlobals();
  toast.dismiss();
});

const names = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((li) => li.querySelector("p")?.textContent);

describe("FormatProfiles", () => {
  it("lists every profile, built-in ones marked, each to copy, edit or delete", async () => {
    fakeApi({ "GET /api/format-profiles": () => Response.json([BEST, AUDIO, MINE]) });
    renderWithQuery(<FormatProfiles />);
    const list = await screen.findByRole("list", { name: "Your profiles" });
    expect(names(list)).toEqual([
      "Best availableDefaultBuilt-in",
      "Audio only (Opus)Built-in",
      "Mine 720p",
    ]);
    // Each says what it downloads in words; a hand-written selector shows as it is.
    for (const words of [
      "Best available · AV1 · MP4 · English subtitles",
      "Audio · Opus · English subtitles",
      "b[height<=720] · any codec · any container · English subtitles",
    ]) {
      expect(within(list).getByText(words)).toBeInTheDocument();
    }
    for (const p of [BEST, AUDIO, MINE]) {
      for (const action of ["Copy", "Edit", "Delete"]) {
        expect(within(list).getByRole("button", { name: `${action} ${p.name}` })).toBeEnabled();
      }
    }
  });

  it("copies a profile under a new name into one of the person's own", async () => {
    const calls = fakeApi({
      "GET /api/format-profiles": () => Response.json([BEST, AUDIO]),
      "POST /api/format-profiles": () =>
        Response.json(profile(4, "Best available (copy)", { builtIn: false }), { status: 201 }),
    });
    renderWithQuery(<FormatProfiles />);
    await userEvent.click(await screen.findByRole("button", { name: "Copy Best available" }));
    const dialog = screen.getByRole("dialog", { name: "Copy Best available" });
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Best available (copy)");
    // SponsorBlock is each person's setting now, never a profile's.
    expect(within(dialog).queryByRole("group", { name: /SponsorBlock/ })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    const posted = calls.find((c) => c.method === "POST")?.body as Record<string, unknown>;
    expect(posted).toMatchObject({ name: "Best available (copy)", format: "bv*+ba/b" });
    expect(posted).not.toHaveProperty("sponsorblockRemove");
  });

  it("edits a built-in like any other (the server makes it the person's own)", async () => {
    const calls = fakeApi({
      "GET /api/format-profiles": () => Response.json([BEST, AUDIO]),
      [`PATCH /api/format-profiles/${BEST.id}`]: () =>
        Response.json(profile(5, "Best available", { builtIn: false, isDefault: true })),
    });
    renderWithQuery(<FormatProfiles />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit Best available" }));
    const dialog = screen.getByRole("dialog", { name: "Edit Best available" });
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Quality" }), "480");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({
        format: "bv*[height<=480]+ba/b[height<=480]",
        videoCodec: "av1",
        mergeFormat: "mp4",
      });
    });
  });

  it("makes a profile the person's default, and deletes one after saying whose it is", async () => {
    const calls = fakeApi({
      "GET /api/format-profiles": () => Response.json([BEST, AUDIO, MINE]),
      "PUT /api/format-profiles/default": () => new Response(null, { status: 204 }),
      [`DELETE /api/format-profiles/${AUDIO.id}`]: () => new Response(null, { status: 204 }),
    });
    renderWithQuery(<FormatProfiles />);
    expect(
      await screen.findByRole("button", { name: "Make Audio only (Opus) your default" }),
    ).toBeInTheDocument();
    // The default has no Make default of its own.
    expect(screen.queryByRole("button", { name: "Make Best available your default" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Make Mine 720p your default" }));
    await waitFor(() => {
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ profileId: MINE.id });
    });

    await userEvent.click(screen.getByRole("button", { name: "Delete Audio only (Opus)" }));
    const confirm = screen.getByRole("alertdialog", {
      name: 'Delete the profile "Audio only (Opus)"?',
    });
    expect(within(confirm).getByText(/everyone else keeps it/)).toBeInTheDocument();
    await userEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === "DELETE")).toBe(true);
    });
  });

  it("resets after asking: the built-ins come back and the person's own stay", async () => {
    let reset = false;
    const after = [BEST, AUDIO, MINE];
    const calls = fakeApi({
      "GET /api/format-profiles": () =>
        Response.json(reset ? after : [{ ...MINE, isDefault: true }]),
      "POST /api/format-profiles/reset": () => {
        reset = true;
        return Response.json(after);
      },
    });
    renderWithQuery(
      <>
        <FormatProfiles />
        <Toaster />
      </>,
    );
    const list = await screen.findByRole("list", { name: "Your profiles" });
    await userEvent.click(screen.getByRole("button", { name: "Reset to defaults" }));
    const ask = screen.getByRole("alertdialog", { name: "Reset your profiles?" });
    expect(within(ask).getByText(/Profiles you added or edited stay/)).toBeInTheDocument();
    await userEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: "Reset to defaults" }));
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Reset" }),
    );
    expect(await screen.findByText("Reset your profiles.")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([
      "/api/format-profiles/reset",
    ]);
    await waitFor(() => {
      expect(names(list)).toEqual([
        "Best availableDefaultBuilt-in",
        "Audio only (Opus)Built-in",
        "Mine 720p",
      ]);
    });
  });
});
