import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it } from "vitest";

import { CopyLine } from "./copy-line";
import { Toaster } from "./sonner";

const clipboardIs = (value: unknown) => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value });
};

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
  act(() => {
    toast.dismiss();
  });
});

async function copy(clipboard: unknown) {
  const user = userEvent.setup();
  clipboardIs(clipboard);
  render(
    <>
      <CopyLine label="command" value="yt-dlp --version" />
      <Toaster />
    </>,
  );
  await user.click(screen.getByRole("button", { name: "Copy command" }));
}

describe("CopyLine", () => {
  it("copies the value and says so", async () => {
    const copied: string[] = [];
    await copy({
      writeText: (text: string) => {
        copied.push(text);
        return Promise.resolve();
      },
    });
    expect(await screen.findByText("Copied.")).toBeInTheDocument();
    expect(copied).toEqual(["yt-dlp --version"]);
  });

  it.each([
    ["the browser refuses", { writeText: () => Promise.reject(new Error("denied")) }],
    // An address without https has no clipboard at all.
    ["there is no clipboard", undefined],
  ])("says to copy it by hand when %s", async (_why, clipboard) => {
    await copy(clipboard);
    expect(await screen.findByText(/select it and copy it by hand/)).toBeInTheDocument();
  });
});
