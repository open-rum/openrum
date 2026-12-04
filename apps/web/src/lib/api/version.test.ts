// @vitest-environment jsdom

import { afterEach, expect, it } from "vitest";
import {
  dismissUpdateVersion,
  formatDisplayVersion,
  isUpdateDismissed,
  readDismissedUpdateVersion,
} from "./version";

afterEach(() => {
  window.localStorage.clear();
});

it("records and reads a dismissed update version", () => {
  expect(readDismissedUpdateVersion()).toBeNull();
  dismissUpdateVersion("v0.1.3");
  expect(readDismissedUpdateVersion()).toBe("v0.1.3");
  expect(isUpdateDismissed("v0.1.3")).toBe(true);
  expect(isUpdateDismissed("v0.1.4")).toBe(false);
});

it("formats product versions as a short vX.Y.Z label", () => {
  expect(formatDisplayVersion("v0.1.4")).toBe("v0.1.4");
  expect(formatDisplayVersion("v0.1.4-0.20261127101438-53432dde99d9+dirty")).toBe("v0.1.4");
  expect(formatDisplayVersion("development")).toBe("development");
});
