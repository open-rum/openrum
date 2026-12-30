// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sweepTheme } from "./themeSweep";

const lightRippleMock = vi.fn();

vi.mock("theme-switch-light-ripple/core", () => ({
  lightRipple: (...args: unknown[]) => lightRippleMock(...args),
}));

const reducedMotion = { matches: false, addEventListener: vi.fn() };

beforeEach(() => {
  reducedMotion.matches = false;
  lightRippleMock.mockReset();
  vi.stubGlobal("matchMedia", () => reducedMotion);
});

afterEach(() => {
  Reflect.deleteProperty(document, "startViewTransition");
  vi.unstubAllGlobals();
});

it("applies reduced-motion changes immediately without invoking lightRipple", () => {
  reducedMotion.matches = true;
  Object.defineProperty(document, "startViewTransition", { configurable: true, value: vi.fn() });
  const change = vi.fn();

  sweepTheme(change);

  expect(change).toHaveBeenCalledOnce();
  expect(lightRippleMock).not.toHaveBeenCalled();
});

it("applies changes immediately when neither WebGL nor View Transitions are available", () => {
  const change = vi.fn();

  sweepTheme(change);

  expect(change).toHaveBeenCalledOnce();
  expect(lightRippleMock).not.toHaveBeenCalled();
});

it("delegates to lightRipple with default options and commits via flushSync", async () => {
  Object.defineProperty(document, "startViewTransition", { configurable: true, value: vi.fn() });
  lightRippleMock.mockImplementation(async (update: () => void) => {
    update();
  });
  const change = vi.fn();

  sweepTheme(change);

  await vi.waitFor(() => expect(lightRippleMock).toHaveBeenCalledOnce());
  expect(lightRippleMock.mock.calls[0]?.[1]).toBeUndefined();
  expect(change).toHaveBeenCalledOnce();
});

it("still commits once if lightRipple fails", async () => {
  Object.defineProperty(document, "startViewTransition", { configurable: true, value: vi.fn() });
  lightRippleMock.mockRejectedValue(new Error("WebGL lost"));
  const change = vi.fn();

  sweepTheme(change);

  await vi.waitFor(() => expect(change).toHaveBeenCalledOnce());
});
