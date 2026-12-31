import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The one scrollbar (`index.css`, the design system's foundations "Scrollbars"): a slim slate pill
 * on a clear track, in the app's theme, for a mouse or trackpad only.
 */

const css = readFileSync(resolve(import.meta.dirname, "index.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/** The body of the first block opened by `prelude` in `text`, up to its matching brace. */
function block(text: string, prelude: string): string {
  const start = text.indexOf(`${prelude} {`);
  if (start === -1) return "";
  let depth = 0;
  for (let i = text.indexOf("{", start); i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) {
      return text.slice(text.indexOf("{", start) + 1, i);
    }
  }
  return "";
}

const FINE_POINTER = "@media (hover: hover) and (pointer: fine)";
const FIREFOX = "@supports not selector(::-webkit-scrollbar)";

/** A declaration's value in the rule for `selector` within `text`. */
const value = (text: string, selector: string, property: string) =>
  new RegExp(`${property}:\\s*([^;]+);`).exec(block(text, selector))?.[1]?.trim();

describe("scrollbars", () => {
  it("are drawn only for a mouse or trackpad, so phones keep their overlay bars", () => {
    const fine = block(css, FINE_POINTER);
    expect(fine).toContain("::-webkit-scrollbar-thumb {");
    expect(fine).toContain(FIREFOX);
    // Nowhere outside that query.
    expect(css.replace(`${FINE_POINTER} {${fine}}`, "")).not.toContain("::-webkit-scrollbar");
  });

  it("take their colors from the theme's tokens, never a literal", () => {
    const fine = block(css, FINE_POINTER);
    const colors = [
      value(fine, "::-webkit-scrollbar-thumb", "background-color"),
      value(fine, "::-webkit-scrollbar-thumb:hover", "background-color"),
      value(fine, "::-webkit-scrollbar-thumb:active", "background-color"),
      value(block(fine, FIREFOX), ":root", "scrollbar-color"),
    ];
    for (const color of colors) {
      expect(color).toMatch(/var\(--[a-z-]+\)/);
      expect(color).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|oklch|lab)\(/i);
    }
    expect(colors[2]).toBe("var(--primary)");
  });

  it("widen the pill under the pointer", () => {
    const fine = block(css, FINE_POINTER);
    const rest = value(fine, "::-webkit-scrollbar-thumb", "border");
    const hover = value(fine, "::-webkit-scrollbar-thumb:hover", "border-width");
    expect(Number.parseFloat(hover ?? "")).toBeLessThan(Number.parseFloat(rest ?? ""));
  });

  it("keep the pill long enough to grab on a long page, either way", () => {
    const fine = block(css, FINE_POINTER);
    for (const property of ["min-height", "min-width"]) {
      expect(value(fine, "::-webkit-scrollbar-thumb", property)).toBe("2.5rem");
    }
  });

  it("set the standard properties for Firefox alone, which would flatten Chrome's pill", () => {
    const firefox = block(css, FIREFOX);
    expect(firefox).toContain("scrollbar-color:");
    expect(firefox).toContain("scrollbar-width: thin");
    const elsewhere = css.replace(`${FIREFOX} {${firefox}}`, "");
    expect(elsewhere).not.toMatch(/scrollbar-(?:color|width)\s*:/);
  });
});
