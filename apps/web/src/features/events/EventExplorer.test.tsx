// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  getBehaviorAnalytics,
  getBehaviorSamples,
  type BehaviorAnalyticsResponse,
  type BehaviorFilters,
} from "@/lib/api/analytics";
import { EventExplorer } from "./EventExplorer";
import { useState } from "react";
import { useEventMetadata } from "./eventMetadata";
import { newReport } from "@/features/analytics/reports/eventReport";

const detailResponse = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("@/lib/api/analytics", async (original) => ({
  ...(await original<typeof import("@/lib/api/analytics")>()),
  getBehaviorSamples: vi.fn().mockResolvedValue({ samples: [], limit: 50 }),
  getBehaviorAnalytics: vi.fn(async () => detailResponse.current),
}));

vi.mock("@/lib/api/issues", async (original) => ({
  ...(await original<typeof import("@/lib/api/issues")>()),
  getSessionTimeline: vi.fn().mockRejectedValue(new Error("not in this test")),
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.releasePointerCapture = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
  window.matchMedia ??= (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.clearAllMocks();
});

const metric = (events: number, users = events) => ({
  events,
  estimated: events,
  uniqueUsers: users,
  uniqueSessions: users,
  approximate: true,
});
const filters: BehaviorFilters = {
  projectId: "p1",
  from: new Date("2026-09-03T00:00:00Z"),
  to: new Date("2026-09-03T06:00:00Z"),
  dimension: "country",
  environment: "production",
};
function response(overrides: Partial<BehaviorAnalyticsResponse> = {}): BehaviorAnalyticsResponse {
  return {
    from: "2026-09-03T00:00:00Z",
    to: "2026-09-03T06:00:00Z",
    dimension: "country",
    interval: "5 MINUTE",
    totals: metric(955, 230),
    trend: [],
    breakdown: [
      { value: "CN", metric: metric(700) },
      { value: "US", metric: metric(255) },
    ],
    catalog: [
      { kind: "page_view", name: "page_view", metric: metric(900, 200) },
      { kind: "custom", name: "order_completed", metric: metric(55, 30) },
    ],
    properties: [{ name: "tier", events: 55, cardinality: 3 }],
    measurements: [],
    freshness: { latestReceivedAt: "2026-09-03T05:59:00Z", ageSeconds: 30, stale: false },
    sampleCount: 955,
    rowLimit: 12,
    ...overrides,
  };
}
function mount(
  data: BehaviorAnalyticsResponse,
  handlers: Partial<Parameters<typeof EventExplorer>[0]> = {},
) {
  detailResponse.current = response({
    totals: metric(55, 30),
    breakdown: [{ value: "CN", metric: metric(40) }],
  });
  const props = {
    filters,
    onSelectEvent: vi.fn(),
    ...handlers,
  };
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <EventExplorer data={data} {...props} />
    </QueryClientProvider>,
  );
  return props;
}
const list = () => within(screen.getByRole("region", { name: "事件列表" }));

describe("event explorer", () => {
  it("opens the leading custom event and leaves trend charts in the drawer", async () => {
    mount(response());
    expect(screen.queryByText("趋势与分布")).toBeNull();
    const summary = within(screen.getByLabelText("核心指标"));
    fireEvent.click(summary.getByRole("button", { name: /order_completed/ }));
    expect(
      await within(await screen.findByRole("dialog")).findByRole("heading", {
        name: "order_completed",
      }),
    ).toBeTruthy();
  });

  it("ranks custom events by absolute change and opens their detail", async () => {
    mount(
      response({
        catalog: [
          { kind: "click", name: "click", metric: metric(700), previousEvents: 1 },
          { kind: "page_view", name: "page_view", metric: metric(3), previousEvents: 900 },
          { kind: "custom", name: "steady", metric: metric(100), previousEvents: 100 },
          { kind: "custom", name: "tiny", metric: metric(9), previousEvents: 1 },
          { kind: "custom", name: "rising", metric: metric(80), previousEvents: 60 },
          { kind: "custom", name: "falling", metric: metric(12), previousEvents: 63 },
          { kind: "custom", name: "unknown", metric: metric(88) },
        ],
      }),
    );
    const summary = within(screen.getByLabelText("核心指标"));
    expect(summary.getByRole("button", { name: /rising/ }).textContent).toContain("↑ 20 次");
    const down = summary.getByRole("button", { name: /falling/ });
    expect(down.textContent).toContain("↓ 51 次");
    fireEvent.click(down);
    expect(
      await within(await screen.findByRole("dialog")).findByRole("heading", { name: "falling" }),
    ).toBeTruthy();
  });

  it("uses server winners outside the current catalog and never reports a flat event as rising", () => {
    mount(
      response({
        customChanges: { decrease: { name: "stopped", events: 0, previousEvents: 310 } },
      }),
    );
    const summary = within(screen.getByLabelText("核心指标"));
    expect(summary.getByText("暂无上涨")).toBeTruthy();
    expect(summary.getByRole("button", { name: /stopped/ }).textContent).toContain("↓ 310 次");
  });

  it("distinguishes missing history from a confirmed zero", () => {
    mount(response());
    expect(screen.getAllByText("暂无对比")).toHaveLength(2);
    cleanup();
    mount(
      response({
        catalog: [
          { kind: "custom", name: "new_event", metric: metric(5), previousEvents: 0 },
          { kind: "custom", name: "flat", metric: metric(13), previousEvents: 13 },
        ],
      }),
    );
    const summary = within(screen.getByLabelText("核心指标"));
    expect(summary.getByRole("button", { name: /new_event/ }).textContent).toContain("↑ 5 次");
    expect(summary.getByText("暂无减少")).toBeTruthy();
  });

  it("hides unfiltered rankings for filtered totals", () => {
    mount(response(), { filters: { ...filters, q: "country:US" } });
    expect(screen.queryByText("触发最多的自定义事件")).toBeNull();
    expect(screen.getByLabelText("核心指标")).toBeTruthy();
  });

  it("combines reports-only and text filters without changing the summary or fetching events", () => {
    function FilteredExplorer() {
      const [only, setReportsOnly] = useState(false);
      const metadata = useEventMetadata("scope");
      return (
        <EventExplorer
          data={response()}
          filters={filters}
          onSelectEvent={vi.fn()}
          directory={{
            project: "p1",
            days: 7,
            view: only ? "configured" : "all",
            setReportsOnly,
            metadata,
            items: [
              { id: "one", favorite: false, report: newReport("custom", "order_completed") },
              { id: "two", favorite: true, report: newReport("custom", "order_completed") },
              { id: "other", favorite: false, report: newReport("custom", "page_view") },
            ],
          }}
        />
      );
    }
    render(<FilteredExplorer />);
    const summary = screen.getByLabelText("核心指标").textContent;
    fireEvent.click(list().getByRole("button", { name: "事件筛选" }));
    const checkbox = screen.getByRole("checkbox", { name: "仅看已有报表的事件" });
    const search = list().getByRole("searchbox");
    const rows = () => list().getAllByRole("row").length - 1;
    expect(rows()).toBe(2);
    expect(list().getAllByRole("link", { name: "分析" })).toHaveLength(2);
    expect(
      list()
        .getAllByRole("link", { name: "分析" })
        .some((link) => link.getAttribute("href")?.includes("order_completed")),
    ).toBe(true);
    fireEvent.click(checkbox);
    expect(rows()).toBe(1);
    expect(list().getByText("order_completed")).toBeTruthy();
    fireEvent.change(search, { target: { value: "page_view" } });
    expect(rows()).toBe(0);
    expect(list().getByText("没有匹配的事件")).toBeTruthy();
    fireEvent.click(checkbox);
    expect(rows()).toBe(1);
    expect(screen.getByLabelText("核心指标").textContent).toBe(summary);
    expect(getBehaviorAnalytics).not.toHaveBeenCalled();
  });

  it("puts the totals above the list and explains sampling only when it matters", async () => {
    const user = userEvent.setup();
    mount(response());
    const totals = screen.getByLabelText("核心指标");
    expect(within(totals).getByText("事件次数")).toBeTruthy();
    expect(within(totals).getByText("触发用户")).toBeTruthy();
    expect(within(totals).getByText("会话数")).toBeTruthy();
    const info = () => screen.getAllByRole("button", { name: "说明" })[0];
    await user.hover(info());
    expect(await screen.findAllByText(/近似去重/)).not.toHaveLength(0);
    expect(screen.queryByText(/按采样率还原/)).toBeNull();
    cleanup();
    mount(response({ totals: { ...metric(1000, 230), estimated: 1500 } }));
    await user.hover(info());
    expect((await screen.findAllByText(/按采样率还原约/)).length).toBeGreaterThan(0);
  });

  it("opens a row with Enter without changing the page's filters", async () => {
    const props = mount(response());
    const row = list().getByText("order_completed").closest("tr")!;
    fireEvent.keyDown(row, { key: "Enter" });
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByLabelText("该事件的核心指标")).toBeTruthy();
    // The drawer only looks; the page's event selector is what filters the page.
    expect(within(dialog).queryByRole("button", { name: "只看这个事件" })).toBeNull();
    expect(props.onSelectEvent).not.toHaveBeenCalled();
  });

  it("follows the visible sort order and keeps the drawer open across events", async () => {
    mount(response());
    fireEvent.click(list().getByRole("button", { name: "次数" }));
    fireEvent.click(list().getByText("order_completed").closest("tr")!);
    const dialog = await screen.findByRole("dialog");
    expect(
      (within(dialog).getByRole("button", { name: "上一个事件" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.keyDown(dialog, { key: "ArrowDown" });
    expect(within(dialog).getByRole("heading", { name: "页面访问" })).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "分析" }).getAttribute("href")).toContain(
      "eventKind=page_view",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "上一个事件" }));
    expect(within(dialog).getByRole("link", { name: "分析" })).toBeTruthy();
    expect(within(dialog).getByRole("heading", { name: "order_completed" })).toBeTruthy();
  });

  it("splits the drawer into an overview and samples, like the API detail", async () => {
    mount(response());
    fireEvent.click(list().getByText("order_completed").closest("tr")!);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByLabelText("该事件的核心指标")).toBeTruthy();
    expect(within(dialog).getByText("人均次数")).toBeTruthy();
    expect(within(dialog).getByRole("heading", { name: "趋势" })).toBeTruthy();
    expect(within(dialog).getByRole("heading", { name: "属性" })).toBeTruthy();
    expect(within(dialog).getByRole("heading", { name: "国家分布" })).toBeTruthy();
    // Samples read raw events, so they wait until their tab is opened.
    expect(getBehaviorSamples).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("tab", { name: /概览/ }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("switches the distribution locally and includes missing groups in the share", async () => {
    mount(response());
    fireEvent.click(list().getByText("order_completed").closest("tr")!);
    const dialog = within(await screen.findByRole("dialog"));
    const ranking = await dialog.findByLabelText("国家分布 分类排行");
    expect(ranking.textContent).toContain("72.7%");
    const queries = vi.mocked(getBehaviorAnalytics).mock.calls.length;
    fireEvent.click(dialog.getByRole("radio", { name: "圆环图" }));
    const legend = dialog.getByLabelText("国家分布 分布列表");
    expect(legend.textContent).toContain("72.7%");
    const remainder = within(legend).getByText("其他").closest("li")!;
    expect(within(remainder).getByText("15")).toBeTruthy();
    expect(within(remainder).getByText("27.3%")).toBeTruthy();
    fireEvent.click(dialog.getByRole("radio", { name: "排行图" }));
    expect(dialog.getByLabelText("国家分布 分类排行").textContent).toContain("72.7%");
    expect(getBehaviorAnalytics).toHaveBeenCalledTimes(queries);
    expect(getBehaviorSamples).not.toHaveBeenCalled();
  });

  it("lists each property's common values and narrows the whole drawer to one", async () => {
    const user = userEvent.setup();
    const props = mount(response(), { filters: { ...filters, q: "attributes.region:cn" } });
    detailResponse.current = response({
      totals: metric(55, 30),
      properties: [
        {
          name: "tier",
          events: 55,
          cardinality: 3,
          topValues: [
            { value: "gold", events: 30 },
            { value: "silver", events: 20 },
          ],
        },
      ],
    });
    fireEvent.click(list().getByText("order_completed").closest("tr")!);
    const dialog = await screen.findByRole("dialog");
    const gold = await within(dialog).findByRole("button", { name: "只看 tier = gold" });
    const analyze = within(dialog).getByRole("link", { name: "分析" }) as HTMLAnchorElement;
    expect(new URL(analyze.href).searchParams.get("eventName")).toBe("order_completed");
    expect(gold.textContent).toContain("54.5%");
    await user.click(gold);
    expect(new URL(analyze.href).searchParams.get("detailAttr.tier")).toBe("gold");
    expect(within(dialog).getByLabelText("详情筛选").textContent).toContain("tier = gold");
    await waitFor(() =>
      expect(vi.mocked(getBehaviorAnalytics).mock.lastCall?.[0].q).toBe(
        "attributes.region:cn AND attributes.tier:gold",
      ),
    );
    await user.click(within(dialog).getByRole("tab", { name: /样本/ }));
    await waitFor(() =>
      expect(vi.mocked(getBehaviorSamples).mock.lastCall?.[0]).toMatchObject({
        eventName: "order_completed",
        q: "attributes.region:cn AND attributes.tier:gold",
      }),
    );
    // The page's own search is left as it was.
    expect(props.onSelectEvent).not.toHaveBeenCalled();
  });

  it("removes a chosen value from the drawer", async () => {
    const user = userEvent.setup();
    mount(response());
    detailResponse.current = response({
      properties: [
        { name: "tier", events: 55, cardinality: 1, topValues: [{ value: "gold", events: 55 }] },
      ],
    });
    fireEvent.click(list().getByText("order_completed").closest("tr")!);
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "只看 tier = gold" }));
    await user.click(within(dialog).getByRole("button", { name: "移除 tier = gold" }));
    expect(within(dialog).queryByLabelText("详情筛选")).toBeNull();
  });

  it("lists samples beside the picked one and says which day they come from", async () => {
    const user = userEvent.setup();
    vi.mocked(getBehaviorSamples).mockResolvedValueOnce({
      limit: 50,
      window: { from: "2026-09-02T03:00:00Z", to: "2026-09-03T03:00:00Z" },
      samples: [
        {
          eventId: "00000000-0000-4000-8000-000000000001",
          timestamp: "2026-09-03T02:59:00Z",
          kind: "custom",
          name: "order_completed",
          route: "/checkout",
          sessionId: "00000000-0000-4000-8000-0000000000aa",
          attributes: { tier: "gold" },
          breadcrumbs: [],
        },
        {
          eventId: "00000000-0000-4000-8000-000000000002",
          timestamp: "2026-09-03T02:58:00Z",
          kind: "custom",
          name: "order_completed",
          route: "/cart",
          sessionId: "00000000-0000-4000-8000-0000000000bb",
          attributes: {},
          breadcrumbs: [],
        },
      ],
    });
    mount(response(), {
      filters: { ...filters, from: new Date("2026-08-27T00:00:00Z") },
    });
    fireEvent.click(list().getByText("order_completed").closest("tr")!);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("tab", { name: /样本/ }));
    expect(await within(dialog).findByText(/最后一次出现/)).toBeTruthy();
    expect(within(dialog).getByRole("tab", { name: /样本/ }).textContent).toContain("2");
    const items = within(within(dialog).getByRole("list", { name: "样本列表" })).getAllByRole(
      "button",
    );
    expect(items[0]!.getAttribute("aria-pressed")).toBe("true");
    const detail = within(dialog).getByRole("article", { name: "样本详情" });
    expect(within(detail).getByText("gold")).toBeTruthy();
    await user.click(items[1]!);
    expect(items[1]!.getAttribute("aria-pressed")).toBe("true");
    expect(
      within(within(dialog).getByRole("article", { name: "样本详情" })).getAllByText("/cart"),
    ).toBeTruthy();
  });

  it("shows measurements in the drawer only when the event has them", async () => {
    mount(response());
    fireEvent.click(list().getByText("order_completed").closest("tr")!);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("heading", { name: "趋势" });
    expect(within(dialog).queryByRole("heading", { name: "测量值" })).toBeNull();
  });

  it("names what is being viewed beside the figures, and clears it", () => {
    const props = mount(response());
    expect(screen.queryByText("全部事件")).toBeNull();
    expect(screen.queryByRole("button", { name: "清除选择" })).toBeNull();
    cleanup();
    const selected = mount(response(), {
      filters: { ...filters, eventKind: "custom", eventName: "order_completed" },
    });
    expect(screen.getByText("正在查看")).toBeTruthy();
    const bar = screen.getByText("正在查看").closest("div")!;
    expect(within(bar).getByText("order_completed")).toBeTruthy();
    fireEvent.click(within(bar).getByRole("button", { name: "清除选择" }));
    expect(selected.onSelectEvent).toHaveBeenCalledWith();
    expect(props.onSelectEvent).not.toHaveBeenCalled();
  });

  it("keeps list shares within the list when the page's totals are narrowed", () => {
    // A search or a selected event narrows the totals, but the list still counts every event.
    mount(response({ totals: metric(45, 40) }), { filters: { ...filters, q: "country:US" } });
    const row = list().getByText("order_completed").closest("tr")!;
    expect(row.textContent).toContain("5.8%");
    expect(row.textContent).not.toContain("122");
  });

  it("marks the filtered event's row as selected", () => {
    mount(response(), {
      filters: { ...filters, eventKind: "custom", eventName: "order_completed" },
    });
    expect(list().getByText("order_completed").closest("tr")?.getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("warns plainly when the data is stale", () => {
    mount(
      response({
        freshness: { latestReceivedAt: "2026-09-03T05:00:00Z", ageSeconds: 2040, stale: true },
      }),
    );
    expect(screen.getByRole("status").textContent).toMatch(/数据更新于 34 分钟前，可能不是最新/);
  });

  it("explains the empty range and points at the next step", () => {
    mount(response({ catalog: [], totals: metric(0), breakdown: [], trend: [] }));
    expect(screen.getByText("当前范围没有事件")).toBeTruthy();
    expect(screen.getByRole("link", { name: "接入 SDK" }).getAttribute("href")).toBe(
      "/projects/p1/onboarding",
    );
  });
});

describe("event list", () => {
  it("shows the default columns and lets the reader choose others, remembering the choice", async () => {
    const user = userEvent.setup();
    mount(response());
    const headers = () =>
      list()
        .getAllByRole("columnheader")
        .map((header) => header.textContent);
    expect(headers()).toEqual(["事件", "次数", "占比", "用户", "会话"]);
    await user.click(list().getByRole("button", { name: "列" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: /人均次数/ }));
    // An open menu hides the rest of the page from assistive technology.
    await user.keyboard("{Escape}");
    expect(headers()).toEqual(["事件", "次数", "占比", "用户", "会话", "人均次数"]);
    expect(window.localStorage.getItem("openrum:event-list-columns")).toContain("perUser");
    cleanup();
    mount(response());
    expect(headers()).toContain("人均次数");
  });

  it("will not hide the event column", async () => {
    const user = userEvent.setup();
    mount(response());
    await user.click(list().getByRole("button", { name: "列" }));
    const name = await screen.findByRole("menuitemcheckbox", { name: /^事件/ });
    expect(name.getAttribute("aria-disabled")).toBe("true");
  });

  it("sorts by a clicked header and flips on a second click", () => {
    mount(response());
    const names = () =>
      list()
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.querySelector("strong")?.textContent);
    expect(names()).toEqual(["页面访问", "order_completed"]);
    fireEvent.click(list().getByRole("button", { name: "次数" }));
    expect(names()).toEqual(["order_completed", "页面访问"]);
  });

  it("does not repeat an event's own name as its type", () => {
    mount(
      response({
        catalog: [
          { kind: "click", name: "click", metric: metric(900, 200) },
          { kind: "custom", name: "order_completed", metric: metric(55, 30) },
        ],
      }),
    );
    const clickRow = list().getByText("元素点击").closest("tr")!;
    expect(within(clickRow).getAllByText("元素点击")).toHaveLength(1);
    const customRow = list().getByText("order_completed").closest("tr")!;
    expect(within(customRow).getByTitle("自定义事件")).toBeTruthy();
  });

  it("shows the type in its own column once that column is on", async () => {
    const user = userEvent.setup();
    mount(response());
    await user.click(list().getByRole("button", { name: "列" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: /^类型/ }));
    await user.keyboard("{Escape}");
    const row = list().getByText("order_completed").closest("tr")!;
    expect(within(row).getAllByText("自定义事件")).toHaveLength(1);
  });
});
