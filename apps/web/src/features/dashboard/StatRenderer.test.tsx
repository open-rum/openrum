// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { StatRenderer } from "./ModuleRenderers";
import { createWidget } from "./model";
import type { ScalarData } from "./adapters";

afterEach(cleanup);

const data: ScalarData = {
  kind: "scalar",
  value: 120,
  unit: "count",
  detail: "100 个采集样本",
  comparison: { change: 20, unit: "percent", previous: 100 },
};

describe("stat card hierarchy", () => {
  it("distinguishes missing samples from measured zero without mounting a chart", () => {
    const widget = createWidget("stat", {
      data: { source: "overview", metrics: ["lcp"] },
      statAppearance: "area-right",
    });
    const { container, rerender } = render(
      <StatRenderer
        widget={widget}
        data={{ ...data, value: null, unit: "ms", insufficient: true }}
      />,
    );
    expect(screen.getByText("暂无性能样本")).toBeTruthy();
    expect(container.querySelector(".dashboard-comparison, [data-slot=chart], .badge")).toBeNull();
    expect(container.textContent).toBe("—暂无性能样本");
    rerender(<StatRenderer widget={widget} data={{ ...data, value: 0, unit: "ms" }} />);
    expect(container.querySelector("[data-module-empty]")).toBeNull();
    expect(container.querySelector("strong")?.textContent).toBe("0ms");
  });
  it("shows the current poor rating even when the metric improved over the previous period", () => {
    const widget = createWidget("stat", { data: { source: "overview", metrics: ["lcp"] } });
    const { container } = render(
      <StatRenderer
        widget={widget}
        data={{
          ...data,
          value: 5000,
          unit: "ms",
          comparison: { change: -20, unit: "percent", previous: 6250 },
        }}
      />,
    );
    expect(screen.getByText("较差")).toBeTruthy();
    expect(container.querySelector(".dashboard-comparison-corner")?.textContent).toBe("-20.0%");
    expect(container.querySelector(".badge-error")).not.toBeNull();
    expect(container.querySelector(".badge-success")).not.toBeNull();
  });
  it.each(["area-right"] as const)(
    "does not fabricate %s when there is no trend data",
    (appearance) => {
      const { container } = render(
        <StatRenderer widget={createWidget("stat", { statAppearance: appearance })} data={data} />,
      );
      expect(container.querySelector(`[data-stat-appearance="${appearance}"]`)).not.toBeNull();
      expect(container.textContent).not.toContain("暂无趋势数据");
      expect(container.querySelector('[data-slot="chart"]')).toBeNull();
    },
  );
  it("shows the value alone and pins the comparison to the top-right corner", () => {
    const { container } = render(<StatRenderer widget={createWidget("stat")} data={data} />);
    const summary = container.firstElementChild!;
    expect([...summary.children].map((child) => child.tagName)).toEqual(["STRONG"]);
    const corner = container.querySelector(".dashboard-comparison-corner")!;
    expect(corner.textContent).toBe("+20.0%");
    expect(container.textContent).not.toContain("较上一周期");
    expect(container.textContent).not.toContain("页面浏览次数");
    expect(container.textContent).not.toContain("采集样本");
  });
  it("explains the comparison and the previous value in its tooltip", () => {
    const { container } = render(<StatRenderer widget={createWidget("stat")} data={data} />);
    expect(screen.getByLabelText("相比上一周期 +20.0%；上一周期 100")).toBeTruthy();
    expect(container.querySelector(".tooltip")?.getAttribute("data-tip")).toBe(
      "较上一周期 +20.0% · 上一周期 100",
    );
  });
  it("shows only the value when there is no previous-period comparison", () => {
    const widget = createWidget("stat", {
      data: { source: "events", metrics: ["uniqueUsers"], dimension: "country" },
    });
    const { container } = render(
      <StatRenderer widget={widget} data={{ ...data, comparison: undefined }} />,
    );
    expect(container.textContent).toBe("120");
    expect(container.querySelector(".dashboard-comparison")).toBeNull();
  });
  it("does not describe insufficient performance samples as a comparable trend", () => {
    const widget = createWidget("stat", { data: { source: "overview", metrics: ["inp"] } });
    const { container } = render(
      <StatRenderer widget={widget} data={{ ...data, unit: "ms", insufficient: true }} />,
    );
    expect(container.querySelector(".dashboard-comparison-corner")?.textContent).toBe("样本不足");
    expect(container.textContent).not.toContain("交互响应耗时 · P75");
    expect(container.textContent).not.toContain("较上一周期");
  });
});
