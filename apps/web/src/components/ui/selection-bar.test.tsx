import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Pause, Pencil, Trash2 } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DESKTOP_QUERY } from "@/lib/media";
import { useSelection } from "@/lib/useSelection";

import { SelectionBar, type SelectionAction } from "./selection-bar";

function windowIs(desktop: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: desktop && query === DESKTOP_QUERY,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A list of `ids` with the bar over it, each id a row to tick. */
function List({
  ids,
  actions,
  limit,
  more,
}: {
  ids: string[];
  actions: SelectionAction[];
  limit?: number;
  more?: boolean;
}) {
  const selection = useSelection(ids);
  return (
    <>
      <SelectionBar
        selection={selection}
        noun={["item", "items"]}
        actions={actions}
        {...(limit === undefined ? {} : { limit })}
        {...(more === undefined ? {} : { more })}
      />
      {selection.active
        ? ids.map((id) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={selection.has(id)}
                onChange={(e) => {
                  selection.toggle(id, e.target.checked);
                }}
              />
              {id}
            </label>
          ))
        : null}
    </>
  );
}

const act = (label: string, over: Partial<SelectionAction> = {}): SelectionAction => ({
  label,
  icon: label === "Edit" ? Pencil : label === "Remove" ? Trash2 : Pause,
  onSelect: vi.fn(),
  ...over,
});

describe("SelectionBar", () => {
  it("over a list with more than it has loaded, counts only the picks and selects all shown", async () => {
    windowIs(true);
    render(<List ids={["a", "b"]} actions={[act("Edit", { primary: true })]} more />);
    expect(screen.queryByText("2 items")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Select" }));
    const bar = screen.getByRole("group", { name: "Selected items" });
    expect(within(bar).getByText("0 selected")).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole("button", { name: "Select all shown" }));
    expect(within(bar).getByText("2 selected")).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "Select none" })).toBeInTheDocument();
  });

  it("starts select mode, counts the picks, and leaves it", async () => {
    windowIs(true);
    render(<List ids={["a", "b", "c"]} actions={[act("Edit", { primary: true })]} />);
    expect(screen.getByText("3 items")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Select" }));
    const bar = screen.getByRole("group", { name: "Selected items" });
    expect(within(bar).getByText("0 of 3 selected")).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "Edit" })).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "b" }));
    expect(within(bar).getByText("1 of 3 selected")).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole("button", { name: "Select all" }));
    expect(within(bar).getByText("3 of 3 selected")).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole("button", { name: "Select none" }));
    expect(within(bar).getByText("0 of 3 selected")).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole("button", { name: "Leave select mode" }));
    expect(screen.queryByRole("group", { name: "Selected items" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Select" })).toHaveFocus();
  });

  it("lays every action out in a row from md up, the destructive one in danger", async () => {
    windowIs(true);
    const edit = act("Edit", { primary: true });
    render(
      <List
        ids={["a", "b"]}
        actions={[edit, act("Pause"), act("Remove", { destructive: true })]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Select" }));
    await userEvent.click(screen.getByRole("button", { name: "Select all" }));
    const bar = screen.getByRole("group", { name: "Selected items" });
    expect(within(bar).getByRole("button", { name: "Pause" })).toBeEnabled();
    expect(within(bar).getByRole("button", { name: "Remove" })).toHaveClass("text-destructive");
    await userEvent.click(within(bar).getByRole("button", { name: "Edit" }));
    expect(edit.onSelect).toHaveBeenCalledOnce();
  });

  it("keeps the main action on a phone, the rest in More actions, leaving out what can't run", async () => {
    windowIs(false);
    const pause = act("Pause");
    render(
      <List
        ids={["a", "b"]}
        actions={[act("Edit", { primary: true }), pause, act("Resume", { disabled: true })]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Select" }));
    await userEvent.click(screen.getByRole("button", { name: "Select all" }));
    const bar = screen.getByRole("group", { name: "Selected items" });
    expect(within(bar).getByRole("button", { name: "Edit" })).toBeEnabled();
    expect(within(bar).queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    await userEvent.click(within(bar).getByRole("button", { name: "More actions" }));
    const sheet = await screen.findByRole("dialog", { name: "More actions" });
    expect(within(sheet).queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: "Pause" }));
    expect(pause.onSelect).toHaveBeenCalledOnce();
  });

  it("acts on no more than the limit at once", async () => {
    windowIs(true);
    render(<List ids={["a", "b", "c"]} actions={[act("Edit", { primary: true })]} limit={2} />);
    await userEvent.click(screen.getByRole("button", { name: "Select" }));
    await userEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled();
    expect(screen.getByText("Up to 2 at a time")).toBeInTheDocument();
  });
});
