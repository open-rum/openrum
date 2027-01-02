// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getPerformance } from "@/lib/api/performance";
import { mockPerformance } from "./mockPerformance";
import { PerformancePage } from "./PerformancePage";

const route = vi.hoisted(() => ({ projectId: "p1" }));
vi.mock("@tanstack/react-router", () => ({ useParams: () => route }));
vi.mock("@/features/devdata/DevDataPage", () => ({
  DevDataQuickEntry: ({ trigger }: { trigger?: React.ReactNode }) => <>{trigger}</>,
}));
vi.mock("@/lib/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/projects")>()),
  getProject: async (id: string) => ({ id, organizationId: id === "p1" ? "org1" : "org2" }),
}));
vi.mock("@/lib/api/performance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/performance")>()),
  getPerformance: vi.fn(async () => ({
    from: "2026-11-04T00:00:00Z",
    to: "2026-11-05T00:00:00Z",
    routes: [],
    trend: [],
  })),
}));

beforeAll(() => {
  globalThis.ResizeObserver = class {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(target: Element) {
      this.callback(
        [{ target, contentRect: { width: 640, height: 240 } } as unknown as ResizeObserverEntry],
        this as unknown as ResizeObserver,
      );
    }
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  route.projectId = "p1";
  window.history.replaceState({}, "", "/projects/p1/performance");
  vi.clearAllMocks();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = () => (
    <QueryClientProvider client={client}>
      <PerformancePage />
    </QueryClientProvider>
  );
  return { view: render(page()), rerenderPage: () => page() };
}

describe("performance project switching", () => {
  it("reloads the selected project without showing the previous project's empty-state action", async () => {
    const { view, rerenderPage } = renderPage();
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "检查性能采集" }).getAttribute("href")).toContain(
        "/p1/",
      ),
    );
    route.projectId = "p2";
    view.rerender(rerenderPage());
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "检查性能采集" }).getAttribute("href")).toContain(
        "/p2/",
      ),
    );
    expect(vi.mocked(getPerformance).mock.calls.at(-1)?.[0].projectId).toBe("p2");
  });
});

describe("performance routes", () => {
  it("reuses complete routes across ranking and percentile changes and keeps headers for empty filters", async () => {
    vi.mocked(getPerformance).mockImplementation(async (filters) => mockPerformance(filters));
    renderPage();
    const list = within(await screen.findByRole("region", { name: "路由性能列表" }));
    expect(list.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("heading", { name: "性能" })).toBeTruthy();
    await waitFor(() =>
      expect(vi.mocked(getPerformance).mock.calls.map((call) => call[2])).toEqual([
        "console",
        "comparison",
      ]),
    );
    await userEvent.click(list.getByRole("button", { name: "CLS P75" }));
    expect(list.getByText("CLS P75 判定")).toBeTruthy();
    expect(
      list.getByRole("button", { name: "CLS P75" }).closest("th")?.hasAttribute("data-active-sort"),
    ).toBe(true);
    await userEvent.type(list.getByRole("searchbox"), "no-such-route");
    await userEvent.click(list.getByRole("button", { name: "INP P75" }));
    expect(list.getByText("INP P75 判定")).toBeTruthy();
    window.history.pushState({}, "", "/projects/p1/performance?metric=INP&percentile=p95");
    window.dispatchEvent(new Event("openrum:urlchange"));
    await screen.findByRole("button", { name: "INP P95" });
    expect(getPerformance).toHaveBeenCalledTimes(2);
  });
  it("rolls relative ranges on five-minute boundaries only", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-04T00:00:02Z"));
      vi.mocked(getPerformance).mockImplementation(async (filters) => mockPerformance(filters));
      window.history.replaceState({}, "", "/projects/p1/performance?timePreset=6h");
      renderPage();
      const advance = async (ms: number) => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      };
      await advance(100);
      await advance(100);
      await advance(4 * 60_000);
      expect(getPerformance).toHaveBeenCalledTimes(2);
      await advance(60_000);
      await advance(100);
      expect(getPerformance).toHaveBeenCalledTimes(4);
      expect(vi.mocked(getPerformance).mock.calls[2]?.[0].to.toISOString()).toBe(
        "2026-11-04T00:06:00.000Z",
      );
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });
  it("reuses both detail periods for a percentile change and reloads them for another metric", async () => {
    vi.mocked(getPerformance).mockImplementation(async (filters) => mockPerformance(filters));
    const navigate = (metric: string, percentile: string) => {
      window.history.pushState(
        {},
        "",
        "/projects/p1/performance?timePreset=6h&route=%2Fcheckout&metric=" +
          metric +
          "&percentile=" +
          percentile,
      );
      window.dispatchEvent(new Event("openrum:urlchange"));
    };
    navigate("LCP", "p75");
    renderPage();
    await screen.findByRole("region", { name: "影响分析" });
    await act(async () => navigate("LCP", "p95"));
    expect(getPerformance).toHaveBeenCalledTimes(2);
    await act(async () => navigate("INP", "p95"));
    await screen.findByRole("region", { name: "影响分析" });
    expect(vi.mocked(getPerformance).mock.calls.map(([f, , view]) => [f.metric, view])).toEqual([
      ["LCP", "console"],
      ["LCP", "comparison"],
      ["INP", "console"],
      ["INP", "comparison"],
    ]);
  });
  it("opens scoring details from the score card", async () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.mocked(getPerformance).mockImplementation(async (filters) => mockPerformance(filters));
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "评分说明" }));
    const panel = await screen.findByRole("dialog", { name: "评分口径与分位数对比" });
    expect(within(panel).getAllByRole("row")).toHaveLength(6);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("appends batches without reloading the summary and searches beyond the first page", async () => {
    vi.mocked(getPerformance).mockImplementation(async (filters, _, _view, page) => {
      const result = mockPerformance(filters);
      const offset = page?.offset ?? 0;
      const all = page?.search ? 1 : 43;
      return {
        ...result,
        routeCounts: { all, poor: 0, "needs-improvement": 0 },
        routes: Array.from({ length: Math.min(20, all - offset) }, (_, index) => ({
          ...result.routes[0]!,
          route: page?.search ? "/found" : "/shop/" + (offset + index),
        })),
      };
    });
    renderPage();
    const list = await screen.findByRole("region", { name: "路由性能列表" });
    expect(list.querySelectorAll("tbody tr")).toHaveLength(20);
    await userEvent.click(screen.getByText("加载更多"));
    await screen.findByText("/shop/39");
    expect(list.querySelectorAll("tbody tr")).toHaveLength(40);
    await userEvent.click(screen.getByText("加载更多"));
    await screen.findByText("/shop/42");
    expect(list.querySelectorAll("tbody tr")).toHaveLength(43);
    expect(screen.queryByText("加载更多")).toBeNull();
    await userEvent.type(screen.getByRole("searchbox"), "found");
    await screen.findByText("/found");
    expect(list.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(
      vi.mocked(getPerformance).mock.calls.map(([, , view, page]) => [view, page?.offset]),
    ).toEqual([
      ["console", undefined],
      ["comparison", undefined],
      ["routes", 20],
      ["routes", 40],
      ["routes", 0],
    ]);
  });
  it("requests only a new ranking for a capped list", async () => {
    vi.mocked(getPerformance).mockImplementation(async (filters, _, view) => {
      const result = mockPerformance(filters);
      const row = result.routes[0]!;
      return {
        ...result,
        routeCounts: { all: view === "routes" ? 1 : 101, poor: 0, "needs-improvement": 0 },
        routes:
          view === "routes"
            ? [{ ...row, route: "/ranked" }]
            : Array.from({ length: 20 }, (_, i) => ({ ...row, route: "/path" + i })),
      };
    });
    renderPage();
    await screen.findByRole("button", { name: "/path0" });
    await userEvent.click(screen.getByRole("button", { name: "CLS P75" }));
    await screen.findByRole("button", { name: "/ranked" });
    expect(vi.mocked(getPerformance).mock.calls.map((call) => call[2])).toEqual([
      "console",
      "comparison",
      "routes",
    ]);
  }, 15000);

  it("supports header sorting, search/rating filters, P75 rating dots and sample hints, whole-row click", async () => {
    vi.mocked(getPerformance).mockImplementation(async (filters) => mockPerformance(filters));
    const { view } = renderPage();

    await waitFor(() => expect(screen.getByRole("button", { name: "/checkout" })).toBeTruthy());

    const routesSection = screen.getByRole("region", { name: "路由性能列表" });
    expect(screen.queryByText("评分口径与分位数对比")).toBeNull();
    expect(screen.queryByText("加载更多")).toBeNull();
    // Each metric keeps its P75 rating even when another column drives sorting.
    const searchRow = screen.getByRole("button", { name: "/search" }).closest("tr")!;
    expect(searchRow.querySelectorAll("[data-metric-rating] .status")).toHaveLength(5);
    const cls = searchRow.querySelectorAll("[data-metric-rating]")[2]!;
    expect(cls.getAttribute("data-metric-rating")).toBe("poor");
    expect(cls.querySelector(".status-error")).not.toBeNull();
    expect(cls.querySelector("[data-tip]")?.getAttribute("data-tip")).toMatch(
      /P75 较差 · [\d,]+ 样本/,
    );
    expect(cls.querySelector(".sr-only")?.textContent).toContain("样本");
    expect(routesSection.textContent).not.toContain("点击路由行");
    expect(searchRow.querySelector("small")).toBeNull();

    // Header sort: clicking LCP P75 toggles descending -> ascending.
    const lcpHeaderBtn = screen.getByRole("button", { name: "LCP P75" });
    expect(lcpHeaderBtn.closest("th")?.getAttribute("aria-sort")).toBe("descending");
    await userEvent.click(lcpHeaderBtn);
    expect(lcpHeaderBtn.closest("th")?.getAttribute("aria-sort")).toBe("ascending");
    const firstRouteAsc = routesSection.querySelector("tbody tr td button")?.textContent;
    expect(firstRouteAsc).toBe("/login");

    // Rating quick filter narrows to poor routes only.
    await userEvent.click(screen.getByRole("button", { name: "路由筛选" }));
    await userEvent.click(screen.getByRole("radio", { name: /^较差/ }));
    expect(screen.queryByRole("button", { name: "/login" })).toBeNull();
    expect(screen.getByRole("button", { name: "/checkout" })).toBeTruthy();

    // Search filter + empty state + reset.
    const searchInput = screen.getByRole("searchbox", { name: "筛选路由" });
    await userEvent.type(searchInput, "no-such-route");
    expect(screen.getByText("没有匹配当前筛选条件的路由")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(screen.getByRole("button", { name: "/checkout" })).toBeTruthy();

    // Whole-row click (on a non-button cell) navigates.
    const checkoutRow = screen.getByRole("button", { name: "/checkout" }).closest("tr")!;
    const pvCell = checkoutRow.querySelectorAll("td")[2]!;
    await userEvent.click(pvCell);
    await waitFor(() => expect(window.location.search).toContain("route=%2Fcheckout"));
    expect(screen.getByRole("region", { name: "影响分析" })).toBeTruthy();
    expect(view.container.querySelector("[data-route-summary]")).not.toBeNull();
  });
});
