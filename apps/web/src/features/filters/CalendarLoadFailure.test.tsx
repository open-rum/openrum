// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AnalysisContextControls } from "./AnalysisContextBar";

vi.mock("./RangeCalendar", async () => {
  throw new TypeError("Failed to fetch dynamically imported module");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([true, false])(
  "keeps quick ranges available when the calendar import fails (wide=%s)",
  async (wide) => {
    vi.stubGlobal("matchMedia", () => ({ matches: wide }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const update = vi.fn();
    const user = userEvent.setup();
    render(
      <AnalysisContextControls
        context={{
          projectId: "test",
          from: new Date("2026-12-13T11:29:00Z"),
          to: new Date("2026-12-13T17:29:00Z"),
          update,
        }}
      />,
      { onCaughtError: () => {} },
    );
    await user.click(screen.getByRole("button", { name: /选择时间范围/ }));
    if (!wide) await user.click(screen.getByRole("button", { name: "自定义日期和时间" }));
    await screen.findByRole("alert");
    expect(update).not.toHaveBeenCalled();
    if (!wide) await user.click(screen.getByRole("button", { name: "快捷时间范围" }));
    await user.click(screen.getByRole("button", { name: "最近 24 小时" }));
    expect(update).toHaveBeenCalledExactlyOnceWith({ timePreset: "24h" });
  },
);
