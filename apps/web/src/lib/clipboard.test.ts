// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { writeClipboardText } from "./clipboard";

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const originalExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand");

afterEach(() => {
  vi.restoreAllMocks();
  if (originalClipboard) {
    Object.defineProperty(navigator, "clipboard", originalClipboard);
  } else {
    Reflect.deleteProperty(navigator, "clipboard");
  }
  if (originalExecCommand) {
    Object.defineProperty(document, "execCommand", originalExecCommand);
  } else {
    Reflect.deleteProperty(document, "execCommand");
  }
});

describe("writeClipboardText", () => {
  it("uses navigator.clipboard.writeText when available", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    await writeClipboardText("hello");
    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("rejects when navigator.clipboard.writeText rejects", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    await expect(writeClipboardText("hello")).rejects.toThrow("denied");
  });

  it("falls back to execCommand('copy') when navigator.clipboard is undefined (plain HTTP)", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    let copied = "";
    const execCommand = vi.fn(() => {
      copied = document.querySelector("textarea")?.value ?? "";
      return true;
    });
    Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });

    await writeClipboardText("fallback-text");
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(copied).toBe("fallback-text");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("rejects when the execCommand fallback does not copy", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    Object.defineProperty(document, "execCommand", { value: () => false, configurable: true });

    await expect(writeClipboardText("text")).rejects.toThrow();
  });

  it("rejects without a synchronous throw when no clipboard path exists", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    Object.defineProperty(document, "execCommand", { value: undefined, configurable: true });

    await expect(writeClipboardText("text")).rejects.toThrow();
  });
});
