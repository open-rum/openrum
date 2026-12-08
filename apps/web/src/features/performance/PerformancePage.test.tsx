// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getPerformance } from "@/lib/api/performance";
import { PerformancePage } from "./PerformancePage";

const route = vi.hoisted(() => ({ projectId: "p1" }));
vi.mock("@tanstack/react-router", () => ({ useParams: () => route }));
vi.mock("@/features/devdata/DevDataPage", () => ({
  DevDataQuickEntry: ({ trigger }: { trigger?: React.ReactNode }) => <>{trigger}</>,
}));
vi.mock("@/lib/api/projects", () => ({
  listOrganizations: async () => ({ organizations: [{ id: "org1" }] }),
  listProjects: async () => ({ projects: [{ id: "p1" }, { id: "p2" }] }),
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

describe("performance dev mock mode", () => {
  it("toggles preview data via the switch and preserves mock params on route drill-down", async () => {
    renderPage();
    const toggle = await screen.findByRole("switch", { name: "使用模拟数据" });
    expect(screen.getByRole("button", { name: /造性能数据/ })).toBeTruthy();

    const callsBeforeMock = vi.mocked(getPerformance).mock.calls.length;
    await userEvent.click(toggle);

    await waitFor(() => expect(screen.getByText("当前显示模拟数据")).toBeTruthy());
    expect(screen.getByRole("button", { name: "/checkout" })).toBeTruthy();
    expect(vi.mocked(getPerformance).mock.calls.length).toBe(callsBeforeMock);

    await userEvent.click(screen.getByRole("button", { name: "/checkout" }));
    await waitFor(() => expect(window.location.search).toContain("mock=1"));
    expect(window.location.search).toContain("route=%2Fcheckout");
    expect(screen.getByRole("region", { name: "影响了谁" })).toBeTruthy();
  });

  it("hides both MockDataNotice and DevDataQuickEntry when ?mock=1&clean=1 is active", async () => {
    window.history.replaceState({}, "", "/projects/p1/performance?mock=1&clean=1");
    renderPage();

    await waitFor(() => expect(screen.getByRole("button", { name: "/checkout" })).toBeTruthy());
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button", { name: /造性能数据/ })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "/checkout" }));
    await waitFor(() => expect(window.location.search).toContain("clean=1"));
    expect(window.location.search).toContain("mock=1");
    expect(screen.queryByRole("button", { name: /造性能数据/ })).toBeNull();
  });

  it("supports header sorting, search/rating filters, off-column poor indicators, whole-row click, and places methodology below routes", async () => {
    window.history.replaceState({}, "", "/projects/p1/performance?mock=1&clean=1");
    const { view } = renderPage();

    await waitFor(() => expect(screen.getByRole("button", { name: "/checkout" })).toBeTruthy());

    // Methodology disclosure sits after the routes table, not between vitals and routes.
    const routesSection = screen.getByRole("region", { name: "路由性能列表" });
    const methodology = screen.getByText("评分口径与分位数对比").closest("details")!;
    expect(
      routesSection.compareDocumentPosition(methodology) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Non-sorting metric columns with poor P75 carry a restrained error indicator (e.g. CLS on /search).
    const searchRow = screen.getByRole("button", { name: "/search" }).closest("tr")!;
    expect(searchRow.querySelector("[data-poor-indicator]")).not.toBeNull();

    // Header sort: clicking LCP P75 toggles descending -> ascending.
    const lcpHeaderBtn = screen.getByRole("button", { name: "LCP P75" });
    expect(lcpHeaderBtn.closest("th")?.getAttribute("aria-sort")).toBe("descending");
    await userEvent.click(lcpHeaderBtn);
    expect(lcpHeaderBtn.closest("th")?.getAttribute("aria-sort")).toBe("ascending");
    const firstRouteAsc = routesSection.querySelector("tbody tr td button")?.textContent;
    expect(firstRouteAsc).toBe("/login");

    // Rating quick filter narrows to poor routes only.
    await userEvent.click(screen.getByRole("button", { name: /^较差/ }));
    expect(screen.queryByRole("button", { name: "/login" })).toBeNull();
    expect(screen.getByRole("button", { name: "/checkout" })).toBeTruthy();

    // Search filter + empty state + reset.
    const searchInput = screen.getByRole("searchbox", { name: "筛选路由" });
    await userEvent.type(searchInput, "no-such-route");
    expect(screen.getByText("没有匹配当前筛选条件的路由")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(screen.getByRole("button", { name: "/checkout" })).toBeTruthy();

    // Whole-row click (on a non-button cell) navigates and preserves mock/clean params.
    const checkoutRow = screen.getByRole("button", { name: "/checkout" }).closest("tr")!;
    const pvCell = checkoutRow.querySelectorAll("td")[2]!;
    await userEvent.click(pvCell);
    await waitFor(() => expect(window.location.search).toContain("route=%2Fcheckout"));
    expect(window.location.search).toContain("mock=1");
    expect(window.location.search).toContain("clean=1");
    expect(view.container.querySelector("[data-route-summary]")).not.toBeNull();
  });
});
