// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLiveFeed } from "./useLiveFeed";

describe("useLiveFeed", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders initial snapshot immediately and drips later arrivals one by one", () => {
    const { result, rerender } = renderHook(
      ({ items, key }) => useLiveFeed(items, key, 400),
      {
        initialProps: {
          items: [{ id: "e2" }, { id: "e1" }],
          key: "proj-1",
        },
      },
    );

    expect(result.current.map((i) => i.id)).toEqual(["e2", "e1"]);

    // Two new items arrive newest-first: e4, e3.
    rerender({
      items: [{ id: "e4" }, { id: "e3" }, { id: "e2" }, { id: "e1" }],
      key: "proj-1",
    });

    // Not inserted immediately; waits for drip cadence.
    expect(result.current.map((i) => i.id)).toEqual(["e2", "e1"]);

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(result.current.map((i) => i.id)).toEqual(["e3", "e2", "e1"]);

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(result.current.map((i) => i.id)).toEqual(["e4", "e3", "e2", "e1"]);
  });

  it("resets immediately when resetKey changes", () => {
    const { result, rerender } = renderHook(
      ({ items, key }) => useLiveFeed(items, key, 400),
      {
        initialProps: {
          items: [{ id: "a1" }],
          key: "env:prod",
        },
      },
    );
    expect(result.current.map((i) => i.id)).toEqual(["a1"]);

    rerender({ items: [{ id: "b1" }], key: "env:staging" });
    expect(result.current.map((i) => i.id)).toEqual(["b1"]);
  });
});
