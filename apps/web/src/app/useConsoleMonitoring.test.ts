// @vitest-environment jsdom

import { getClient } from "@openrum/browser";
import { renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { expect, it, vi } from "vitest";
import { useConsoleMonitoring } from "./useConsoleMonitoring";

it("keeps one SDK active across remounts and releases its hooks when monitoring stops", async () => {
  const requests: string[] = [];
  const transport = vi.fn(async (input: RequestInfo | URL) => {
    requests.push(new URL(String(input), location.href).pathname);
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal("fetch", transport);
  const dsn = "https://test@rum.example.test/ingest/v1/envelope";
  const view = renderHook((value: string | undefined) => useConsoleMonitoring(value), {
    initialProps: dsn as string | undefined,
    wrapper: StrictMode,
  });
  try {
    await waitFor(() => expect(getClient()?.options.dsn).toBe(dsn));
    const first = getClient();
    view.rerender(dsn);
    expect(getClient()).toBe(first);
    view.rerender(undefined);
    view.rerender(dsn.replace("test@", "second@"));
    await waitFor(() => expect(getClient()?.options.dsn).toContain("second@"));
    expect(first?.state).toBe("closed");
    expect(requests.filter((path) => path === "/api/v1/sdk/config")).toHaveLength(2);
    view.rerender(undefined);
    await waitFor(() => expect(getClient()).toBeUndefined());
    expect(window.fetch).toBe(transport);
  } finally {
    view.unmount();
    await getClient()?.close();
    vi.unstubAllGlobals();
  }
});
