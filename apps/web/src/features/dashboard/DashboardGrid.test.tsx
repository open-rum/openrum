// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getTopIssues } from "@/lib/api/client";
import { DashboardGrid } from "./DashboardGrid";
import { createWidget } from "./model";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  getTopIssues: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("defers a card, preserves its result across rolling ticks and clears it on filter changes", async () => {
  let intersect: (near: boolean) => void = () => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
        intersect = (near) => act(() => callback([{ isIntersecting: near }]));
      }
      observe() {}
      disconnect() {}
    },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const widgets = [createWidget("top-issues")];
  const grid = (minutes: number, environment = "production") => {
    const from = new Date(Date.UTC(2026, 8, 1, 0, minutes));
    return (
      <QueryClientProvider client={client}>
        <DashboardGrid
          userId="user"
          widgets={widgets}
          filters={{ projectId: "project", from, to: new Date(+from + 3600000), environment }}
          timePreset="1h"
          activeTabs={{}}
          editing={false}
          disabled={false}
          onChange={vi.fn()}
          onConfigure={vi.fn()}
          onActiveTabChange={vi.fn()}
        />
      </QueryClientProvider>
    );
  };
  vi.mocked(getTopIssues)
    .mockImplementationOnce(async (f) => ({
      from: f.from.toISOString(),
      to: f.to.toISOString(),
      topIssues: [],
      freshness: { latestReceivedAt: null, ageSeconds: null, stale: false },
    }))
    .mockImplementation(() => new Promise(() => {}));
  const view = render(grid(0));
  expect(getTopIssues).not.toHaveBeenCalled();
  intersect(true);
  const empty = await screen.findByText("暂无数据");
  intersect(false);
  view.rerender(grid(5));
  expect(getTopIssues).toHaveBeenCalledTimes(1);
  expect(empty.isConnected).toBe(true);
  intersect(true);
  await waitFor(() => expect(getTopIssues).toHaveBeenCalledTimes(2));
  expect(empty.isConnected).toBe(true);
  view.rerender(grid(5, "staging"));
  expect(empty.isConnected).toBe(false);
});
