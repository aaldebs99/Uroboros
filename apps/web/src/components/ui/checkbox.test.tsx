import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { Checkbox } from "./checkbox";

describe("Checkbox", () => {
  it("stays dashed after a click that changed nothing, as long as it is still mixed", async () => {
    // A click whose change failed, or hasn't come back yet: the box is still what its props say.
    render(
      <Checkbox aria-label="Later" checked={false} indeterminate onChange={() => undefined} />,
    );
    const box = screen.getByRole<HTMLInputElement>("checkbox", { name: "Later" });
    expect(box.indeterminate).toBe(true);
    await userEvent.click(box);
    expect(box.checked).toBe(false);
    expect(box.indeterminate).toBe(true);
  });
});
