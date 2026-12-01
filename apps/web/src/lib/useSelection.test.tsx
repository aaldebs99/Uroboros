import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useSelection } from "./useSelection";

describe("useSelection", () => {
  it("picks ids in the list's order, all or none, and forgets them on leaving", () => {
    const { result } = renderHook(() => useSelection(["a", "b", "c"]));
    expect(result.current.active).toBe(false);
    act(() => {
      result.current.start();
    });
    act(() => {
      result.current.toggle("c", true);
      result.current.toggle("a", true);
    });
    expect(result.current.ids).toEqual(["a", "c"]);
    expect([result.current.count, result.current.total]).toEqual([2, 3]);
    expect(result.current.has("b")).toBe(false);
    act(() => {
      result.current.selectAll();
    });
    expect(result.current.allSelected).toBe(true);
    act(() => {
      result.current.toggle("b", false);
    });
    expect(result.current.ids).toEqual(["a", "c"]);
    act(() => {
      result.current.selectNone();
    });
    expect(result.current.count).toBe(0);
    act(() => {
      result.current.selectAll();
      result.current.stop();
    });
    expect([result.current.active, result.current.count]).toEqual([false, 0]);
  });

  it("drops an id that leaves the list", () => {
    const { result, rerender } = renderHook(({ ids }) => useSelection(ids), {
      initialProps: { ids: ["a", "b"] },
    });
    act(() => {
      result.current.start();
      result.current.selectAll();
    });
    rerender({ ids: ["b"] });
    expect(result.current.ids).toEqual(["b"]);
    expect(result.current.allSelected).toBe(true);
  });
});
