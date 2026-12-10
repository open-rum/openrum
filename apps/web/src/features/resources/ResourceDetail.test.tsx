// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  getResourceSamples,
  type ResourceFilters,
  type ResourceSamples,
} from "@/lib/api/resources";
import { ResourceDetail } from "./ResourceDetail";

vi.mock("@/lib/api/resources", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/resources")>()),
  getResourceSamples: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const stats = {
  loads: 40,
  estimated: 400,
  failures: 0,
  failureRate: 0,
  cacheHits: 10,
  sizedLoads: 30,
  cacheHitRate: 1 / 3,
  p50: 80,
  p75: 120,
  p95: 480,
  transferBytes: 30_000,
  avgTransferBytes: 1000,
  sufficient: true,
};

const filters: ResourceFilters = {
  projectId: "p1",
  from: new Date("2026-12-10T00:00:00Z"),
  to: new Date("2026-12-10T06:00:00Z"),
  onlyFailed: false,
  sort: "loads",
  page: 1,
  url: "https://cdn.example/app.:hash.js",
  selectedType: "script",
};

it("shows the server's summary and countries, and links each load to its session event", async () => {
  const response: ResourceSamples = {
    samples: [
      {
        eventId: "00000000-0000-4000-8000-000000000001",
        timestamp: "2026-12-10T05:00:00.000Z",
        type: "script",
        url: filters.url!,
        host: "cdn.example",
        status: 200,
        success: true,
        cacheHit: false,
        durationMs: 480,
        transferSize: 0,
        encodedBodySize: 0,
        pageUrl: "https://shop.example/",
        country: "JP",
        sessionId: "00000000-0000-4000-8000-0000000000aa",
      },
    ],
    truncated: false,
    summary: { type: "script", host: "cdn.example", url: filters.url!, ...stats },
    countries: [{ country: "JP", ...stats }],
  };
  vi.mocked(getResourceSamples).mockResolvedValue(response);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResourceDetail
        filters={filters}
        resource={{ url: filters.url!, type: "script" }}
        onClose={() => undefined}
      />
    </QueryClientProvider>,
  );
  // Not on the current page and no failures known yet: it opens on the latest loads.
  expect(vi.mocked(getResourceSamples).mock.calls[0]?.[2]).toBe("recent");
  await waitFor(() => expect(screen.getByLabelText("资源汇总").textContent).toContain("400"));
  expect(screen.getByLabelText("地区分布").textContent).toContain("JP");
  // The header names the file, its host, and copies the full address.
  expect(screen.getByRole("heading", { name: /app\.:hash\.js/ })).toBeTruthy();
  expect(screen.getByTitle("域名").textContent).toBe("cdn.example");
  expect(screen.getByRole("button", { name: "复制完整资源地址" })).toBeTruthy();
  const link = screen.getByRole("link", { name: "查看会话" });
  expect(link.getAttribute("href")).toContain("event=00000000-0000-4000-8000-000000000001");
  // The time itself is no longer a hidden link, and an opaque size reads "—", not 0 B.
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(screen.getByLabelText("加载记录").textContent).not.toContain("0 B");
});

it("opens on the tab its origin asked for", () => {
  vi.mocked(getResourceSamples).mockReturnValue(new Promise(() => undefined));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResourceDetail
        filters={{ ...filters, sample: "slow" }}
        resource={{ url: filters.url!, type: "script" }}
        onClose={() => undefined}
      />
    </QueryClientProvider>,
  );
  expect(vi.mocked(getResourceSamples).mock.calls[0]?.[2]).toBe("slow");
});
