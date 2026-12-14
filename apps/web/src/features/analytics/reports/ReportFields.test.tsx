// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReportFields } from "./ReportFields";

afterEach(cleanup);
const props = () => ({
  attributes: ["property:platform", "property:psp", "country"],
  numbers: ["amount"],
  fields: [{ id: "count" }],
  close: vi.fn(),
  apply: vi.fn(),
});
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
it("previews the selected structure without applying until explicitly started", () => {
  const p = props();
  render(<ReportFields inline {...p} />);
  click("开始分析");
  fireEvent.click(screen.getByRole("checkbox", { name: "platform" }));
  const table = within(screen.getByRole("table"));
  expect(table.getAllByRole("columnheader").map((el) => el.textContent)).toEqual([
    "platform",
    "事件次数",
  ]);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "国家" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "国家" }));
  expect(p.apply).not.toHaveBeenCalled();
  click("开始分析");
  expect(p.apply).toHaveBeenCalledWith(
    [{ id: "property:platform" }, { id: "country" }, { id: "count" }],
    "property:platform",
  );
});
it("keeps aliases, additional fields and the chart dimension local until applied", () => {
  const p = props();
  p.fields.unshift({ id: "property:platform" });
  render(<ReportFields {...p} rank="property:platform" />);
  click("添加分组");
  fireEvent.click(screen.getByRole("checkbox", { name: "psp" }));
  click("完成分组");
  click("改名 psp");
  fireEvent.change(screen.getByRole("textbox", { name: "显示名称 psp" }), {
    target: { value: "服务商" },
  });
  click("完成 psp");
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "property:psp" } });
  expect(p.apply).not.toHaveBeenCalled();
  click("应用更改");
  expect(p.apply).toHaveBeenCalledWith(
    [{ id: "property:platform" }, { id: "property:psp", alias: "服务商" }, { id: "count" }],
    "property:psp",
  );
  expect(p.fields).toHaveLength(2);
});
it("falls back when removing a chart group and discards pending edits on cancel", () => {
  const p = props();
  p.fields.unshift({ id: "country" }, { id: "property:psp" });
  render(<ReportFields {...p} rank="property:psp" />);
  click("移除 psp");
  expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("country");
  click("取消");
  expect(p.close).toHaveBeenCalled();
  expect(p.apply).not.toHaveBeenCalled();
});
