// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountBrandMotion } from "@openrum/design-tokens/brand-motion";

function setup() {
  const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  mark.innerHTML =
    '<defs><mask id="eyes"></mask></defs><g class="signal-scout__body" mask="url(#eyes)"></g>';
  const preference = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => preference);
  let hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  return {
    mark,
    motion: mountBrandMotion(mark),
    setHidden(value: boolean) {
      hidden = value;
      document.dispatchEvent(new Event("visibilitychange"));
    },
    setReducedMotion(value: boolean) {
      preference.matches = value;
      preference.dispatchEvent(new Event("change"));
    },
  };
}

describe("navigation brand motion", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("replaces a running teleport and gives the latest navigation its own 400 ms", () => {
    const { mark, motion } = setup();
    expect(mark.dataset.markMotion).toBeUndefined();

    motion.navigate();
    vi.advanceTimersByTime(250);
    const first = mark.querySelector(".nav-mark__slices");
    motion.navigate();
    expect(mark.querySelectorAll(".nav-mark__slices")).toHaveLength(1);
    expect(mark.querySelector(".nav-mark__slices")).not.toBe(first);

    vi.advanceTimersByTime(399);
    expect(mark.dataset.markMotion).toBe("teleport");
    vi.advanceTimersByTime(1);
    expect(mark.dataset.markMotion).toBeUndefined();
    expect(mark.querySelector(".nav-mark__slices")).toBeNull();

    motion.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("pauses the idle deadline while hidden and pauses sleeping marks across page restoration", () => {
    const { mark, motion, setHidden } = setup();
    vi.advanceTimersByTime(120_000);
    setHidden(true);
    motion.navigate();
    vi.advanceTimersByTime(180_000);
    expect(mark.dataset.markMotion).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);

    setHidden(false);
    vi.advanceTimersByTime(59_999);
    expect(mark.dataset.markMotion).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(mark.dataset.markMotion).toBe("sleep");

    window.dispatchEvent(new Event("pagehide"));
    expect(mark.dataset.markPaused).toBe("");
    window.dispatchEvent(new Event("pageshow"));
    expect(mark.dataset.markPaused).toBeUndefined();
    expect(mark.dataset.markMotion).toBe("sleep");
    motion.dispose();
  });

  it("cancels a transition and idle work when reduced motion is enabled", () => {
    const { mark, motion, setReducedMotion } = setup();
    motion.navigate();
    setReducedMotion(true);
    expect(mark.dataset.markMotion).toBeUndefined();

    motion.navigate();
    vi.advanceTimersByTime(180_000);
    expect(mark.dataset.markMotion).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    motion.dispose();
  });

  it("clears a paused nap when motion is reduced in the background", () => {
    const { mark, motion, setHidden, setReducedMotion } = setup();
    vi.advanceTimersByTime(180_000);
    setHidden(true);
    expect(mark.dataset.markPaused).toBe("");

    setReducedMotion(true);
    expect(mark.dataset.markMotion).toBeUndefined();
    expect(mark.dataset.markPaused).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);

    setReducedMotion(false);
    vi.advanceTimersByTime(180_000);
    expect(mark.dataset.markMotion).toBeUndefined();
    setHidden(false);
    vi.advanceTimersByTime(179_999);
    expect(mark.dataset.markMotion).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(mark.dataset.markMotion).toBe("sleep");
    motion.dispose();
  });

  it("keeps the original mark usable without a motion preference API", () => {
    vi.stubGlobal("matchMedia", undefined);
    const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const motion = mountBrandMotion(mark);
    motion.navigate();
    expect(mark.childElementCount).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    motion.dispose();
  });
});
