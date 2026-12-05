import { describe, expect, it } from "vitest";
import { behaviorAnalyticsSchema } from "@/lib/api/analytics";
import { overviewResponseSchema } from "@/lib/api/client";
import { metricsResultSchema } from "@/lib/api/metricsQuery";
import type { OverviewFilters } from "@/lib/filters/schema";
import { adaptMetricTable, adaptRankedTable } from "./adaptCatalog";
import { adaptPlot, adaptStat } from "./adapters";
import { defaultDashboard } from "./builtIn";
import { ecommerceWidgets } from "./ecommerce";
import { buildMockDashboardData } from "./mockDashboard";
import { createWidget, type Widget } from "./model";
import { moduleQueryOptions } from "./queries";

const filters: OverviewFilters = {
  projectId: "proj-mock",
  from: new Date("2026-12-03T12:00:00.000Z"),
  to: new Date("2026-12-04T12:00:00.000Z"),
  environment: "production",
};

function assertWidgetValid(widget: Widget) {
  const data = buildMockDashboardData(widget, filters, 24);
  if (data.source === "catalog") {
    expect(() => metricsResultSchema.parse(data.result)).not.toThrow();
    if (widget.type === "stat") {
      const stat = adaptStat(widget, data);
      expect(stat.value).not.toBeNull();
      expect(Number.isFinite(stat.value)).toBe(true);
      if (widget.statAppearance !== "plain") {
        expect(stat.trend?.empty).toBe(false);
      }
    } else if (widget.type === "timeseries" || widget.type === "breakdown") {
      const plot = adaptPlot(widget, data);
      expect(plot.empty).toBe(false);
      expect(plot.rows.length).toBeGreaterThan(0);
    } else if (widget.type === "ranked-table") {
      const ranked = adaptRankedTable(data.result, filters);
      expect(ranked.rows.length).toBeGreaterThan(0);
      expect(ranked.rows[0].sparkline.length).toBeGreaterThan(0);
    } else if (widget.type === "metric-table") {
      const matrix = adaptMetricTable(data.result);
      expect(matrix.rows.length).toBeGreaterThan(0);
      expect(matrix.columns.length).toBe(widget.data.metrics.length);
    }
  } else if (data.source === "overview") {
    expect(() => overviewResponseSchema.parse(data.result)).not.toThrow();
    expect(data.result.topIssues.length).toBeGreaterThan(0);
  } else {
    expect(() => behaviorAnalyticsSchema.parse(data.result)).not.toThrow();
    const plot = adaptPlot(widget, data);
    expect(plot.empty).toBe(false);
  }
}

describe("buildMockDashboardData", () => {
  it("produces schema-valid non-empty data for every widget in the built-in default dashboard", () => {
    for (const widget of defaultDashboard().widgets) {
      assertWidgetValid(widget);
    }
  });

  it("produces schema-valid non-empty data for every widget in the e-commerce template", () => {
    const widgets = ecommerceWidgets();
    for (const widget of widgets) {
      assertWidgetValid(widget);
    }

    const funnel = widgets.find((w) => w.title === "购买漏斗事件");
    expect(funnel).toBeDefined();
    const funnelData = buildMockDashboardData(funnel!, filters, 24);
    expect(funnelData.source).toBe("catalog");
    if (funnelData.source === "catalog") {
      const sums = (funnelData.result.groups ?? []).map((group) =>
        group.points.reduce((acc, p) => acc + (p?.value ?? 0), 0),
      );
      expect(sums).toHaveLength(4);
      // Funnel groups descend strictly: view_item > add_to_cart > begin_checkout > purchase.
      expect(sums[0]).toBeGreaterThan(sums[1]);
      expect(sums[1]).toBeGreaterThan(sums[2]);
      expect(sums[2]).toBeGreaterThan(sums[3]);
    }
  });

  it("supports legacy events widgets and keeps mock queries isolated from real cache keys", async () => {
    const eventsWidget = createWidget("timeseries", {
      data: { source: "events", metrics: ["estimated"], dimension: "country" },
    });
    assertWidgetValid(eventsWidget);

    const realOptions = moduleQueryOptions(eventsWidget, filters, "user-1", 24, false);
    const mockOptions = moduleQueryOptions(eventsWidget, filters, "user-1", 24, true);
    expect(realOptions.queryKey[0]).toBe("dashboard-data");
    expect(mockOptions.queryKey[0]).toBe("dashboard-data-mock");
    const result = await mockOptions.queryFn({ signal: new AbortController().signal });
    expect(result.source).toBe("events");
  });
});
