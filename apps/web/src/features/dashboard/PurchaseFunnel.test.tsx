// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { queryFunnel } from "@/lib/api/analytics";
import { PurchaseFunnel } from "./PurchaseFunnel";

vi.mock("@/lib/api/analytics", () => ({ queryFunnel: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const filters = {
  projectId: "store",
  environment: "test",
  from: new Date("2026-01-01T00:00:00Z"),
  to: new Date("2026-01-02T00:00:00Z"),
};
const steps = ["view_item", "add_to_cart", "begin_checkout", "purchase"];
function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PurchaseFunnel filters={filters} steps={steps}>
        original chart
      </PurchaseFunnel>
    </QueryClientProvider>,
  );
}
it("uses ordered sessions, showing cumulative conversion and loss since the preceding step", async () => {
  vi.mocked(queryFunnel).mockImplementation(async (def) => ({
    from: def.from.toISOString(),
    to: def.to.toISOString(),
    identity: "session_id",
    dimension: def.dimension,
    windowSeconds: def.windowSeconds,
    approximate: true,
    breakdown: [],
    samples: [],
    steps: def.steps.map((step, i) => ({
      ...step,
      index: i + 1,
      sessions: [100, 50, 25, 12][i],
      conversionFromPrevious: [null, 0.5, 0.5, 0.48][i],
      conversionFromFirst: [null, 0.5, 0.25, 0.12][i],
    })),
  }));
  show();
  expect(await screen.findByText("12.0%")).toBeTruthy();
  expect(screen.getByText("流失 13")).toBeTruthy();
  expect(vi.mocked(queryFunnel).mock.calls[0][0]).toMatchObject({
    ...filters,
    windowSeconds: 3600,
    steps: steps.map((name) => ({ name, kind: "custom" })),
  });
});
it("keeps event trends accessible when the session query fails", async () => {
  vi.mocked(queryFunnel).mockRejectedValue(new Error());
  show();
  expect(await screen.findByText(/漏斗暂不可用/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "事件趋势" }));
  expect(screen.getByText("original chart")).toBeTruthy();
});
