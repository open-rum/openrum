// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { CombinedVitalTrend } from "./CombinedVitalTrend";
import { PerformanceOverview, VitalThresholdBar } from "./PerformanceOverview";

beforeAll(() => {
  // jsdom has no layout, so a chart never learns its size. This observer reports a fixed one
  // as soon as it is asked to watch an element.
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
afterEach(cleanup);

const metric = (p75: number) => ({ p50: p75, p75, p95: p75, samples: 100, sufficient: true });
const trend = ["2026-11-01T00:00:00Z", "2026-11-01T01:00:00Z", "2026-11-01T02:00:00Z"].map(
  (bucket, index) => ({
    bucket,
    lcp: metric(2400 + index * 100),
    inp: metric(180 + index * 10),
    cls: metric(0.08),
    fcp: metric(1600),
    ttfb: metric(700),
  }),
);

describe("CombinedVitalTrend", () => {
  it("shows only a gradient area for the current period", async () => {
    const { container } = render(<CombinedVitalTrend trend={trend} percentile="p75" />);
    expect(screen.queryByRole("radiogroup", { name: "图表类型" })).toBeNull();
    expect(screen.getByRole("img", { name: /LCP P75.*面积图/ })).toBeTruthy();
    await waitFor(() => expect(container.querySelectorAll(".recharts-area")).toHaveLength(1));
    expect(container.querySelector(".recharts-area-area")?.getAttribute("fill")).toMatch(
      /^url\(#.+\)$/,
    );
    expect(container.querySelector(".recharts-bar, .recharts-line")).toBeNull();
  });

  it("selects one metric and toggles the aligned comparison independently", async () => {
    const range = {
      from: "2026-11-01T00:00:00Z",
      to: "2026-11-01T03:00:00Z",
      intervalSeconds: 3600,
    };
    const previousTrend = trend.map((point) => ({
      ...point,
      bucket: new Date(Date.parse(point.bucket) - 10800000).toISOString(),
    }));
    const { container } = render(
      <CombinedVitalTrend
        trend={trend}
        range={range}
        previousTrend={previousTrend}
        percentile="p75"
      />,
    );
    expect(screen.getByRole("img", { name: /LCP P75/ })).toBeTruthy();
    await waitFor(() => expect(container.querySelectorAll(".recharts-area-area")).toHaveLength(2));
    const fills = [...container.querySelectorAll(".recharts-area-area")].map((path) =>
      path.getAttribute("fill"),
    );
    expect(fills[0]).toMatch(/-previous\)$/);
    expect(fills[1]).not.toEqual(fills[0]);
    expect(container.querySelector('.recharts-area-curve[stroke-dasharray="5 4"]')).not.toBeNull();
    expect(container.querySelectorAll(".recharts-reference-line")).toHaveLength(2);
    await userEvent.click(screen.getByRole("radio", { name: "CLS" }));
    expect(screen.getByRole("img", { name: /CLS P75/ })).toBeTruthy();
    expect(container.textContent).toContain("≤ 0.1");
    await userEvent.click(screen.getByRole("switch", { name: "上一周期" }));
    await waitFor(() => expect(container.querySelectorAll(".recharts-area-area")).toHaveLength(1));
    expect(container.querySelector('.recharts-area-curve[stroke-dasharray="5 4"]')).toBeNull();
    expect(screen.getByRole("img", { name: /CLS P75.*面积图/ })).toBeTruthy();
  });

  it("draws dashed partial edge segments for unaligned boundary buckets", async () => {
    const { container } = render(
      <CombinedVitalTrend
        trend={trend}
        range={{
          from: "2026-11-01T00:00:00Z",
          to: "2026-11-01T02:25:00Z",
          intervalSeconds: 3600,
        }}
        percentile="p75"
      />,
    );
    // The partial edge keeps the same fill and a distinct dashed stroke.
    await waitFor(() => expect(container.querySelectorAll(".recharts-area")).toHaveLength(2));
    expect(container.querySelector('.recharts-area-curve[stroke-dasharray="4 4"]')).not.toBeNull();
    expect(container.textContent).not.toContain("流量下降");
    expect(container.textContent).toContain("P75 · 每 1 小时");
  });
});

describe("VitalThresholdBar", () => {
  it("draws good, needs-improvement and poor bands up to 1.5× the poor threshold", () => {
    const { container } = render(<VitalThresholdBar name="LCP" value={3000} />);
    const [good, needs] = container.querySelectorAll<HTMLElement>(".performance-threshold > span");
    // Track ends at 6000 ms: good is 2500, needs-improvement 1500.
    expect(parseFloat(good.style.width)).toBeCloseTo(41.67, 1);
    expect(parseFloat(needs.style.width)).toBeCloseTo(25, 1);
    expect(
      parseFloat(container.querySelector<HTMLElement>("[data-threshold-marker]")!.style.left),
    ).toBe(50);
    expect(container.textContent).toContain("≤ 2.5s");
    expect(container.textContent).toContain("> 4s");
  });

  it("pins slow values to the end with an overflow badge and omits the marker without a value", () => {
    const slow = render(<VitalThresholdBar name="INP" value={5000} />);
    const marker = slow.container.querySelector<HTMLElement>("[data-threshold-marker]")!;
    expect(parseFloat(marker.style.left)).toBe(99);
    expect(marker.hasAttribute("data-threshold-overflow")).toBe(true);
    expect(slow.container.querySelector("[data-threshold-overflow-badge]")?.textContent).toContain(
      "750ms",
    );
    expect(slow.container.textContent).toContain("≤ 200ms");
    cleanup();
    const within = render(<VitalThresholdBar name="INP" value={300} />);
    expect(within.container.querySelector("[data-threshold-overflow-badge]")).toBeNull();
    cleanup();
    const missing = render(<VitalThresholdBar name="CLS" value={null} />);
    expect(missing.container.querySelector("[data-threshold-marker]")).toBeNull();
    expect(missing.container.textContent).toContain("> 0.25");
  });
});

describe("CombinedVitalTrend percentile", () => {
  it("leaves the percentile choice to the page header", () => {
    render(<CombinedVitalTrend trend={trend} percentile="p95" />);
    expect(screen.queryByRole("combobox", { name: "统计分位数" })).toBeNull();
    expect(screen.getByRole("img", { name: /P95/ })).toBeTruthy();
  });
});

describe("PerformanceOverview vitals", () => {
  // LCP is good at P75 (2000ms) but poor at P95 (6000ms).
  const summary = {
    route: "*",
    pageViews: 100,
    lcp: { p50: 1500, p75: 2000, p95: 6000, samples: 100, sufficient: true },
    inp: metric(150),
    cls: metric(0.05),
    fcp: metric(1200),
    ttfb: metric(500),
  };
  const lcpStat = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLElement>(".stat")].find((stat) =>
      stat.textContent?.startsWith("LCP"),
    )!;

  it("moves the threshold marker with the page percentile but keeps the P75 rating", async () => {
    const { container } = render(
      <PerformanceOverview summary={summary} trend={trend} percentile="p95" />,
    );
    const stat = lcpStat(container);
    expect(stat.querySelector(".stat-value")?.textContent).toBe("6.00s");
    // 6000ms on a 0–6000ms track pins to the end, not at P75's 2000ms.
    const marker = stat.querySelector<HTMLElement>("[data-threshold-marker]")!;
    expect(parseFloat(marker.style.left)).toBe(99);
    expect(stat.querySelector(".badge")?.textContent).toBe("P75 良好");
    expect(stat.querySelector(".stat-desc")?.textContent).not.toContain("P75");
    expect(screen.queryByText("按权重合成 · 固定按 P75")).toBeNull();
    await userEvent.hover(screen.getByRole("button", { name: "评分说明" }));
    expect((await screen.findByRole("tooltip")).textContent).toContain("按权重合成 · 固定按 P75");
  });

  it("compares the selected percentile only when both samples are sufficient", () => {
    const previous = { ...summary, lcp: { ...summary.lcp, p75: 4000, p95: 3000 } };
    const card = (p: typeof previous, percentile: "p75" | "p95") => (
      <PerformanceOverview
        summary={summary}
        previousSummary={p}
        trend={trend}
        percentile={percentile}
      />
    );
    const { container, rerender } = render(card(previous, "p75"));
    expect(lcpStat(container).textContent).toContain("↓ 50.0%");
    expect(container.querySelector('[data-vital-metric="INP"] .stat-value')?.textContent).toBe(
      "150ms",
    );
    expect(container.querySelector('[data-vital-metric="CLS"] .stat-value')?.textContent).toBe(
      "0.050",
    );
    rerender(card(previous, "p95"));
    expect(lcpStat(container).textContent).toContain("↑ 100.0%");
    for (const lcp of [
      { ...previous.lcp, sufficient: false },
      { ...previous.lcp, p95: 0 },
    ]) {
      rerender(card({ ...previous, lcp }, "p95"));
      expect(lcpStat(container).textContent).not.toContain("较上一周期");
    }
  });

  it("compares complete scores and ranks poor metrics by weighted loss", () => {
    const current = { ...summary, lcp: metric(4000), cls: metric(0.4), inp: metric(500) };
    const { rerender } = render(
      <PerformanceOverview
        summary={current}
        previousSummary={summary}
        trend={trend}
        percentile="p75"
      />,
    );
    expect(screen.getByText("LCP / INP")).toBeTruthy();
    expect(screen.getByText(/^-\d+ 分$/)).toBeTruthy();
    rerender(
      <PerformanceOverview
        summary={current}
        previousSummary={{ ...summary, inp: { ...summary.inp, sufficient: false } }}
        trend={trend}
        percentile="p75"
      />,
    );
    expect(screen.getByText("上一周期样本不足")).toBeTruthy();
  });

  it("drops the P75 prefix on the badge when P75 is the page percentile", () => {
    const { container } = render(
      <PerformanceOverview summary={summary} trend={trend} percentile="p75" />,
    );
    const stat = lcpStat(container);
    expect(stat.querySelector(".badge")?.textContent).toBe("良好");
    const marker = stat.querySelector<HTMLElement>("[data-threshold-marker]")!;
    expect(parseFloat(marker.style.left)).toBeCloseTo((2000 / 6000) * 100, 0);
  });

  it("links hover and click lock across score ring, vital cards and combined trend", async () => {
    const { container } = render(
      <PerformanceOverview summary={summary} trend={trend} percentile="p75" />,
    );
    const trendCard = container.querySelector(".performance-combined-card")!;
    const inpCard = container.querySelector('[data-vital-metric="INP"]')!;
    const fcpSector = container.querySelector('[data-score-metric="FCP"]')!;

    fireEvent.pointerEnter(inpCard);
    expect(trendCard.getAttribute("data-highlighted-metric")).toBe("INP");
    expect(container.querySelector('[data-score-metric="INP"]')?.hasAttribute("data-active")).toBe(
      true,
    );

    fireEvent.pointerLeave(inpCard);
    expect(trendCard.getAttribute("data-highlighted-metric")).toBeNull();

    // Clicking locks highlight even after pointer leaves; clicking again unlocks.
    await userEvent.click(inpCard);
    fireEvent.pointerLeave(inpCard);
    expect(inpCard.getAttribute("aria-pressed")).toBe("true");
    expect(trendCard.getAttribute("data-highlighted-metric")).toBe("INP");

    await userEvent.click(inpCard);
    expect(inpCard.getAttribute("aria-pressed")).toBe("false");
    expect(trendCard.getAttribute("data-highlighted-metric")).toBeNull();

    // Selecting a ring sector switches the single visible metric.
    fireEvent.click(fcpSector);
    expect(trendCard.getAttribute("data-highlighted-metric")).toBe("FCP");
    expect(screen.getByRole("img", { name: /FCP P75/ })).toBeTruthy();
    await waitFor(() => expect(container.querySelectorAll(".recharts-area")).toHaveLength(1));
  });
});
