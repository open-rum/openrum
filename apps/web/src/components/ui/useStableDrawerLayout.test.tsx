// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useStableDrawerLayout } from "./useStableDrawerLayout";

let frames: Map<number, FrameRequestCallback>;
let nextId: number;

beforeEach(() => {
  frames = new Map();
  nextId = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextId, callback);
    return nextId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function tick() {
  const current = [...frames.values()];
  frames.clear();
  act(() => current.forEach((callback) => callback(0)));
}

it("waits for opening motion and stable geometry, even when the drawer starts open", () => {
  const node = document.createElement("div");
  let x = 400;
  const motion = {
    playState: "running",
    playbackRate: 1,
    effect: { getComputedTiming: () => ({ endTime: 500 }) },
  };
  node.getAnimations = vi.fn(() => [motion as unknown as Animation]);
  node.getBoundingClientRect = vi.fn(() => ({ x, y: 0, width: 100, height: 600 }) as DOMRect);
  const { result } = renderHook(() => useStableDrawerLayout(node));
  tick();
  tick();
  expect(result.current).toBe(false);

  motion.playState = "finished";
  tick();
  x = 0;
  tick();
  expect(result.current).toBe(false);
  tick();
  expect(result.current).toBe(true);
  expect(frames.size).toBe(0);
});

it("settles with cancelled or absent motion and discards the previous drawer's callback", () => {
  const first = document.createElement("div");
  const second = document.createElement("div");
  const motion = {
    playState: "running",
    playbackRate: 1,
    effect: { getComputedTiming: () => ({ endTime: 500 }) },
  };
  second.getAnimations = vi.fn(() => [motion as unknown as Animation]);
  const { result, rerender, unmount } = renderHook(useStableDrawerLayout, { initialProps: first });
  tick();
  rerender(second);
  expect(frames.size).toBe(1);
  tick();
  tick();
  expect(result.current).toBe(false);
  motion.playState = "idle";
  tick();
  tick();
  expect(result.current).toBe(true);

  rerender(first);
  expect(result.current).toBe(false);
  tick();
  tick();
  expect(result.current).toBe(true);
  rerender(second);
  unmount();
  expect(frames.size).toBe(0);
});
