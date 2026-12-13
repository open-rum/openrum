// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { tr } from "@/i18n";
import { ProjectErrorTrend } from "./ProjectErrorTrend";
import { projectErrorHours } from "./projectErrorHours";

const from = "2026-09-20T00:00:00Z";
const to = "2026-09-21T00:00:00Z";
const hours = projectErrorHours(from, to, 3600);
const series = [
  { bucket: "2026-09-20T23:00:00Z", errorEvents: 4000 },
  { bucket: "2026-09-20T06:00:00Z", errorEvents: 2000 },
  { bucket: "2026-09-20T02:00:00Z", errorEvents: 0 },
  { bucket: "2026-09-20T00:00:00Z", errorEvents: 1 },
  { bucket: to, errorEvents: 8000 },
];

afterEach(cleanup);

describe("project error trend", () => {
  it("keeps all 24 hours ordered, including when none were observed", () => {
    expect(hours.map((hour) => hour.timestamp)).toEqual(
      Array.from({ length: 24 }, (_, index) => Date.parse(from) + index * 3_600_000),
    );
    expect(projectErrorHours(from, to, 60)).toEqual([]);
    expect(projectErrorHours(undefined, to, 3600)).toEqual([]);
    const view = render(<ProjectErrorTrend hours={hours} series={[]} />);
    const slots = view.getAllByRole("option");
    expect(slots).toHaveLength(24);
    expect(
      slots.every((slot) => slot.getAttribute("aria-label")?.includes(tr("此时段无数据"))),
    ).toBe(true);
  });

  it("anchors the positive bars at zero and keeps zero distinct from an absent bucket", async () => {
    const view = render(<ProjectErrorTrend hours={hours} series={series} />);
    const slots = view.getAllByRole("option");
    expect(slots[0].firstElementChild?.firstElementChild?.getAttribute("style")).toContain(
      "height: 2px",
    );
    expect(slots[6].firstElementChild?.firstElementChild?.getAttribute("style")).toContain("10px");
    expect(slots[23].firstElementChild?.firstElementChild?.getAttribute("style")).toContain("20px");
    expect(slots[1].firstElementChild?.firstElementChild).toBeNull();
    expect(slots[2].firstElementChild?.firstElementChild).not.toBeNull();
    fireEvent.pointerOver(slots[1], { pointerType: "mouse" });
    const tooltip = await view.findByRole("tooltip");
    expect(within(tooltip).getByText(hours[1].label)).toBeTruthy();
    expect(within(tooltip).getByText(tr("此时段无数据"))).toBeTruthy();
    fireEvent.pointerOver(slots[2], { pointerType: "mouse" });
    expect(within(tooltip).getByText(tr("{0} 条错误事件", "0"))).toBeTruthy();
  });

  it("reads exact counts using one keyboard stop and can dismiss the reading", async () => {
    const view = render(<ProjectErrorTrend hours={hours} series={series} />);
    const chart = view.getByRole("listbox");
    const slots = view.getAllByRole("option");
    expect(chart.tabIndex).toBe(0);
    expect(slots.every((slot) => slot.tabIndex === -1)).toBe(true);
    fireEvent.keyDown(chart, { key: "End" });
    const tooltip = await view.findByRole("tooltip");
    expect(within(tooltip).getByText(tr("{0} 条错误事件", "4,000"))).toBeTruthy();
    fireEvent.keyDown(chart, { key: "Home" });
    expect(chart.getAttribute("aria-activedescendant")).toBe(slots[0].id);
    fireEvent.keyDown(chart, { key: "ArrowRight" });
    expect(chart.getAttribute("aria-activedescendant")).toBe(slots[1].id);
    expect(within(tooltip).getByText(tr("此时段无数据"))).toBeTruthy();
    fireEvent.keyDown(chart, { key: "Escape" });
    expect(view.queryByRole("tooltip")).toBeNull();
  });

  it("lets a tap open precise hour navigation, including for an all-zero series", async () => {
    const zeros = hours.map(({ timestamp }) => ({
      bucket: new Date(timestamp).toISOString(),
      errorEvents: 0,
    }));
    const view = render(<ProjectErrorTrend hours={hours} series={zeros} />);
    const chart = view.getByRole("listbox");
    const slots = view.getAllByRole("option");
    fireEvent.pointerDown(slots[0], { pointerType: "touch" });
    expect(view.queryByRole("dialog")).toBeNull();
    fireEvent.click(slots[0]);
    const dialog = await view.findByRole("dialog");
    expect(within(dialog).getByText(tr("{0} 条错误事件", "0"))).toBeTruthy();
    expect(within(dialog).getByLabelText(tr("上一个小时")).hasAttribute("disabled")).toBe(true);
    fireEvent.click(within(dialog).getByLabelText(tr("下一个小时")));
    expect(chart.getAttribute("aria-activedescendant")).toBe(slots[1].id);
    expect(within(dialog).getByText(hours[1].label)).toBeTruthy();
  });
});
