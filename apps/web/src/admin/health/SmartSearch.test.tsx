import type { SmartSearchStatus } from "@uroboros/contract";
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { fakeApi } from "@/test/fakeApi";
import { renderInRouter } from "@/test/render";

import { SmartSearch } from "./SmartSearch";

const on: SmartSearchStatus = {
  state: "on",
  model: "base",
  extension: { installed: "1.0.0", offered: "1.0.0", tooOld: false, updatable: false },
  videosRead: 512,
  videosWithStills: 627,
};
async function show(status: SmartSearchStatus) {
  const calls = fakeApi({ "GET /api/admin/smart-search": () => Response.json(status) });
  await renderInRouter(<SmartSearch />);
  await waitFor(() => {
    expect(calls).not.toEqual([]);
  });
}

describe("Admin › Health's smart search", () => {
  it("says how many videos have been read, and by which model", async () => {
    await show(on);
    expect(await screen.findByText("512 of 627 videos ready")).toBeInTheDocument();
    expect(screen.getByText(/base model/)).toBeInTheDocument();
    expect(screen.queryByText(/ALTER EXTENSION/)).toBeNull();
  });

  it("says the extension is too old, and how to update it where the server has a newer one", async () => {
    const extension = { installed: "0.6.2", offered: "1.0.0", tooOld: true, updatable: true };
    await show({ ...on, state: "no_extension", extension });
    expect(await screen.findByText(/0\.7\.0 or newer/)).toBeInTheDocument();
    expect(screen.getByText(/0\.6\.2/)).toBeInTheDocument();
    expect(screen.getByText("ALTER EXTENSION vector UPDATE;")).toBeInTheDocument();
    expect(screen.queryByText("CREATE EXTENSION vector;")).toBeNull();
    expect(screen.queryByText(/goes on working/)).toBeNull();
  });

  it("offers no update that would leave it too old", async () => {
    const extension = { installed: "0.5.1", offered: "0.6.2", tooOld: true, updatable: false };
    await show({ ...on, state: "no_extension", extension });
    expect(await screen.findByText(/0\.5\.1/)).toBeInTheDocument();
    expect(screen.queryByText(/EXTENSION vector/)).toBeNull();
    expect(screen.getByRole("link", { name: "How to add it" })).toBeInTheDocument();
  });

  it("offers no statement that would change nothing when the server's own is too old", async () => {
    const extension = { installed: null, offered: "0.5.1", tooOld: true, updatable: false };
    await show({ ...on, state: "no_extension", extension });
    expect(await screen.findByText(/0\.5\.1/)).toBeInTheDocument();
    expect(screen.queryByText(/EXTENSION vector/)).toBeNull();
    expect(screen.getByRole("link", { name: "How to add it" })).toBeInTheDocument();
  });

  it("shows nothing while it is off", async () => {
    await show({ ...on, state: "off", model: null });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("heading", { name: "Smart search" })).toBeNull();
  });

  it("gives the statement to run when the server has a newer extension", async () => {
    await show({
      ...on,
      extension: { installed: "0.8.7", offered: "1.0.0", tooOld: false, updatable: true },
    });
    expect(await screen.findByText("ALTER EXTENSION vector UPDATE;")).toBeInTheDocument();
    expect(screen.getByText(/0\.8\.7/)).toBeInTheDocument();
    // It goes on working meanwhile.
    expect(screen.getByText("512 of 627 videos ready")).toBeInTheDocument();
  });

  it("gives the statement that turns the extension on where the server has it", async () => {
    await show({
      ...on,
      state: "no_extension",
      extension: { installed: null, offered: "1.0.0", tooOld: false, updatable: false },
    });
    expect(await screen.findByText("CREATE EXTENSION vector;")).toBeInTheDocument();
    expect(screen.queryByText(/videos ready/)).toBeNull();
  });

  it("says the server has no such extension where there is none to turn on", async () => {
    await show({
      ...on,
      state: "no_extension",
      extension: { installed: null, offered: null, tooOld: false, updatable: false },
    });
    expect(await screen.findByText(/Postgres server doesn.t have it/)).toBeInTheDocument();
    expect(screen.queryByText("CREATE EXTENSION vector;")).toBeNull();
    expect(screen.getByRole("link", { name: /how to add it/i })).toHaveAttribute(
      "href",
      expect.stringContaining("docs/smart-search.md#the-extension"),
    );
  });

  it("says it is fetching its model", async () => {
    await show({ ...on, state: "fetching_model" });
    expect(await screen.findByText(/Fetching its model/)).toBeInTheDocument();
  });
});
