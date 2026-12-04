// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MockDataNotice } from "./MockDataNotice";
import { appendDevMockParams, useDevMockState } from "./mockData";

function Harness() {
  const { enabled, setEnabled, hidden, setHidden } = useDevMockState();
  return (
    <MockDataNotice
      enabled={enabled}
      onChange={setEnabled}
      hidden={hidden}
      onHide={() => setHidden(true)}
    />
  );
}

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe("MockDataNotice", () => {
  it("switches preview data on and says so while it shows", () => {
    render(<Harness />);
    const toggle = screen.getByRole("switch", { name: "使用模拟数据" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("当前显示模拟数据")).toBeTruthy();
  });

  it("hides the banner for clean screenshots and restores it with Alt+Shift+M", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("switch", { name: "使用模拟数据" }));
    fireEvent.click(screen.getByRole("button", { name: "隐藏提示条" }));
    expect(screen.queryByRole("status")).toBeNull();

    fireEvent.keyDown(window, { altKey: true, shiftKey: true, code: "KeyM" });
    expect(screen.getByText("当前显示模拟数据")).toBeTruthy();
  });

  it("reads ?mock=1&clean=1 from URL and preserves flags on internal links", () => {
    window.history.replaceState({}, "", "/projects/p1/issues?mock=1&clean=1");
    render(<Harness />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(appendDevMockParams("/projects/p1/issues/fp1?sort=events", true, true)).toBe(
      "/projects/p1/issues/fp1?sort=events&mock=1&clean=1",
    );
    expect(appendDevMockParams("/projects/p1/issues/fp1?sort=events", false, false)).toBe(
      "/projects/p1/issues/fp1?sort=events",
    );
  });
});
