import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Download, Eye, ExternalLink, Pin } from "lucide-react";
import { describe, expect, it, vi } from "vitest";

import { Button } from "./button";
import { type MenuAction, ResponsiveMenu } from "./responsive-menu";

/** A ⋮ menu with two toggle rows (one on), a hairline, and a page to open in a new tab. */
const actions: MenuAction[] = [
  { label: "Watched", icon: Eye, checked: false, onSelect: () => undefined },
  { label: "Pinned", icon: Pin, checked: true, onSelect: () => undefined },
  {
    label: "Open the page",
    icon: ExternalLink,
    href: "https://example.com/v",
    external: true,
    separated: true,
  },
];

function renderMenu(rows: MenuAction[] = actions) {
  render(
    <ResponsiveMenu
      title="More actions"
      actions={rows}
      trigger={<Button aria-label="More actions">⋮</Button>}
    />,
  );
  return userEvent.click(screen.getByRole("button", { name: "More actions" }));
}

/** A row that can't be picked now, saying why under its label. */
const unavailable = (onSelect: () => void): MenuAction[] => [
  {
    label: "Download VOD",
    icon: Download,
    disabled: true,
    note: "Already downloading this broadcast's VOD",
    onSelect,
  },
];

describe("ResponsiveMenu on a phone (a bottom sheet)", () => {
  it("says which toggle rows are on", async () => {
    await renderMenu();
    expect(screen.getByRole("button", { name: "Pinned" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Watched" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("opens an external page in a new tab rather than saving it", async () => {
    await renderMenu();
    const link = screen.getByRole("link", { name: "Open the page" });
    expect(link).toHaveAttribute("href", "https://example.com/v");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).not.toHaveAttribute("download");
  });
});

describe("a row that can't be picked now", () => {
  it("is disabled on a phone, saying why under its label", async () => {
    const onSelect = vi.fn();
    await renderMenu(unavailable(onSelect));
    const row = screen.getByRole("button", { name: "Download VOD" });
    expect(row).toBeDisabled();
    expect(row).toHaveAccessibleDescription("Already downloading this broadcast's VOD");
    expect(row).toHaveTextContent("Already downloading this broadcast's VOD");
  });

  it("is disabled in the dropdown, saying why under its label", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const onSelect = vi.fn();
    await renderMenu(unavailable(onSelect));
    const row = await screen.findByRole("menuitem", { name: "Download VOD" });
    expect(row).toHaveAttribute("aria-disabled", "true");
    expect(row).toHaveAccessibleDescription("Already downloading this broadcast's VOD");
    await userEvent.click(row, { pointerEventsCheck: 0 });
    expect(onSelect).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("a toggle row that can't be picked now", () => {
  const toggle = (onSelect: () => void): MenuAction[] => [
    {
      label: "Pinned",
      icon: Pin,
      checked: false,
      disabled: true,
      note: "Pin limit reached",
      onSelect,
    },
  ];

  it("is disabled on a phone, saying why", async () => {
    await renderMenu(toggle(vi.fn()));
    const row = screen.getByRole("button", { name: "Pinned" });
    expect(row).toBeDisabled();
    expect(row).toHaveAccessibleDescription("Pin limit reached");
  });

  it("is disabled in the dropdown, saying why, and doesn't toggle", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const onSelect = vi.fn();
    await renderMenu(toggle(onSelect));
    const row = await screen.findByRole("menuitemcheckbox", { name: "Pinned" });
    expect(row).toHaveAttribute("aria-disabled", "true");
    expect(row).toHaveAccessibleDescription("Pin limit reached");
    await userEvent.click(row, { pointerEventsCheck: 0 });
    expect(onSelect).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("can't be a link: a page to open or a file to save is never disabled", () => {
    // @ts-expect-error A link row has no disabled state.
    const link: MenuAction = {
      label: "Open the page",
      icon: ExternalLink,
      href: "https://example.com/v",
      disabled: true,
    };
    expect(link.href).toBe("https://example.com/v");
  });
});

describe("ResponsiveMenu from md up (a dropdown)", () => {
  it("makes toggle rows checkbox items, and puts a hairline before a separated row", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await renderMenu();
    expect(await screen.findByRole("menuitemcheckbox", { name: "Pinned" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("menuitemcheckbox", { name: "Watched" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    const link = screen.getByRole("menuitem", { name: "Open the page" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.previousElementSibling).toHaveAttribute("role", "separator");
  });

  // A menu isn't modal: the page keeps its scrollbar and scrolls (a locked one hid the scrollbar,
  // and the fixed top bar jumped into its place).
  it("leaves the page's scrolling alone while open, and closes on Escape", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    await renderMenu();
    expect(await screen.findByRole("menu", { name: "More actions" })).toBeInTheDocument();
    expect(document.body).not.toHaveAttribute("data-scroll-locked");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
