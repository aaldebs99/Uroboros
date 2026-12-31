import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeApi } from "@/test/fakeApi";
import { renderWithQuery } from "@/test/render";

import { SiteCookies } from "./SiteCookies";

const T = "2026-12-30T10:00:00.000Z";
const youtube = { site: "youtube.com", state: "ok", savedAt: T, lastUsedAt: null };
const none = { enabled: true, sites: [] };

const cookie = (domain: string, name: string, value: string) =>
  `${domain}\tTRUE\t/\tTRUE\t0\t${name}\t${value}\n`;
const HEADER = "# Netscape HTTP Cookie File\n";
const cookiesTxt = (text: string) => new File([text], "cookies.txt", { type: "text/plain" });

const openDialog = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "Add cookies" }));
  return screen.getByRole("dialog", { name: "Add cookies" });
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SiteCookies", () => {
  it("warns first, in full, with the command that gets them", async () => {
    fakeApi({ "GET /api/me/site-cookies": () => Response.json(none) });
    renderWithQuery(<SiteCookies />);
    const dialog = await openDialog();
    const warning = within(dialog).getByRole("alert");
    expect(warning).toHaveTextContent(
      "DISCOURAGED!Using your personal accounts and cookies leaves you susceptible to getting banned.",
    );
    expect(warning).toHaveTextContent(
      "The cookies you provide are stored encrypted on the server and will never be used automatically. Using cookies will only ever be offered when a download attempt fails.",
    );
    expect(within(warning).getByRole("link", { name: "Read more" })).toHaveAttribute(
      "href",
      "https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp",
    );
    expect(warning).toHaveTextContent(
      "To get your cookies, run yt-dlp --cookies-from-browser [browser] --cookies cookies.txt",
    );
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("lists the file's sites with none ticked, and sends only the ones picked", async () => {
    const calls = fakeApi({
      "GET /api/me/site-cookies": () => Response.json(none),
      "PUT /api/me/site-cookies/youtube.com": () => Response.json(youtube),
    });
    renderWithQuery(<SiteCookies />);
    const dialog = await openDialog();
    await userEvent.upload(
      within(dialog).getByLabelText("Choose cookies.txt"),
      cookiesTxt(
        HEADER +
          cookie("bank.example", "session", "all-my-money") +
          cookie(".youtube.com", "SID", "abc") +
          cookie(".youtube.com", "HSID", "def"),
      ),
    );
    const sites = await within(dialog).findByRole("group", { name: "Sites in the file" });
    const ticks = within(sites).getAllByRole("checkbox");
    expect(ticks.map((t) => (t as HTMLInputElement).checked)).toEqual([false, false]);
    expect(sites).toHaveTextContent("youtube.com2 cookies");
    expect(sites).toHaveTextContent("bank.example1 cookie");
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(within(sites).getByRole("checkbox", { name: "youtube.com" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    const sent = calls.filter((c) => c.method !== "GET");
    expect(sent).toEqual([
      expect.objectContaining({
        path: "/api/me/site-cookies/youtube.com",
        body: {
          cookies:
            HEADER + cookie(".youtube.com", "SID", "abc") + cookie(".youtube.com", "HSID", "def"),
        },
      }),
    ]);
    expect(JSON.stringify(calls)).not.toContain("all-my-money");
  });

  it("finds a site among many by its name, keeping what is ticked", async () => {
    fakeApi({ "GET /api/me/site-cookies": () => Response.json(none) });
    renderWithQuery(<SiteCookies />);
    const dialog = await openDialog();
    const many = Array.from({ length: 30 }, (_, i) => cookie(`site${String(i)}.example`, "a", "1"));
    await userEvent.upload(
      within(dialog).getByLabelText("Choose cookies.txt"),
      cookiesTxt(HEADER + many.join("") + cookie(".vimeo.com", "a", "1")),
    );
    const sites = await within(dialog).findByRole("group", { name: "Sites in the file" });
    expect(within(sites).getAllByRole("checkbox")).toHaveLength(31);
    await userEvent.click(within(sites).getByRole("checkbox", { name: "site3.example" }));
    await userEvent.type(within(dialog).getByRole("searchbox", { name: "Search sites" }), "vime");
    expect(within(sites).getAllByRole("checkbox")).toHaveLength(1);
    await userEvent.click(within(sites).getByRole("checkbox", { name: "vimeo.com" }));
    // Both named, though the search hides one of them.
    expect(within(dialog).getByText("To save: site3.example, vimeo.com")).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByRole("searchbox", { name: "Search sites" }));
    expect(
      within(sites)
        .getAllByRole("checkbox")
        .filter((t) => (t as HTMLInputElement).checked),
    ).toHaveLength(2);
  });

  it("says when a file has no cookies in it, and takes another", async () => {
    fakeApi({ "GET /api/me/site-cookies": () => Response.json(none) });
    renderWithQuery(<SiteCookies />);
    const dialog = await openDialog();
    await userEvent.upload(
      within(dialog).getByLabelText("Choose cookies.txt"),
      cookiesTxt("nothing of the kind"),
    );
    expect(await within(dialog).findByText(/no cookies in that file/i)).toBeInTheDocument();
    expect(within(dialog).queryByRole("group")).not.toBeInTheDocument();
    await userEvent.upload(
      within(dialog).getByLabelText("Choose cookies.txt"),
      cookiesTxt(HEADER + cookie(".vimeo.com", "a", "1")),
    );
    expect(await within(dialog).findByRole("group", { name: "Sites in the file" })).toBeVisible();
    expect(within(dialog).queryByText(/no cookies in that file/i)).not.toBeInTheDocument();
  });

  it("keeps the dialog and says why when a site can't be saved", async () => {
    fakeApi({
      "GET /api/me/site-cookies": () => Response.json(none),
      "PUT /api/me/site-cookies/vimeo.com": () =>
        Response.json({ code: "conflict", message: "saving cookies needs a key" }, { status: 409 }),
    });
    renderWithQuery(<SiteCookies />);
    const dialog = await openDialog();
    await userEvent.upload(
      within(dialog).getByLabelText("Choose cookies.txt"),
      cookiesTxt(HEADER + cookie(".vimeo.com", "a", "1")),
    );
    await userEvent.click(await within(dialog).findByRole("checkbox", { name: "vimeo.com" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText(/saving cookies needs a key/)).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: "vimeo.com" })).toBeChecked();
  });

  it("lists the saved sites, when each was last used, and removes one after asking", async () => {
    const vimeo = { site: "vimeo.com", state: "unreadable", savedAt: T, lastUsedAt: T };
    const calls = fakeApi({
      "GET /api/me/site-cookies": () => Response.json({ enabled: true, sites: [vimeo, youtube] }),
      "DELETE /api/me/site-cookies/youtube.com": () => new Response(null, { status: 204 }),
    });
    renderWithQuery(<SiteCookies />);
    const list = await screen.findByRole("list", { name: "Saved cookies" });
    const [first, second] = within(list).getAllByRole("listitem");
    expect(first).toHaveTextContent("vimeo.comSave again");
    expect(first).toHaveTextContent(/Last used/);
    expect(second).toHaveTextContent(/Never used/);
    await userEvent.click(
      within(list).getByRole("button", { name: "Remove the youtube.com cookies" }),
    );
    const ask = screen.getByRole("alertdialog", { name: "Remove your youtube.com cookies?" });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await userEvent.click(within(ask).getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === "DELETE")).toBe(true);
    });
  });

  it("offers nothing to add on a server without a key", async () => {
    fakeApi({
      "GET /api/me/site-cookies": () => Response.json({ enabled: false, sites: [] }),
    });
    renderWithQuery(<SiteCookies />);
    expect(await screen.findByText("Saving cookies is off on this server")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add cookies" })).not.toBeInTheDocument();
  });
});
