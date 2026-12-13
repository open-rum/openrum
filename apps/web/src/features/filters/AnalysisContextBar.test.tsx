// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/api/projects";
import {
  AnalysisContextControls,
  AnalysisContextProvider,
  AnalysisEnvironmentFilter,
  useAnalysisContextState,
} from "./AnalysisContextBar";

const projectId = "11111111-1111-4111-8111-111111111111";
const project = { id: projectId } as Project;

// The range calendar is a separate module that loads when the custom range opens. Loading it
// once up front keeps the first test that opens it from racing a cold dynamic import, which is
// slow on a loaded CI machine.
beforeAll(async () => {
  await import("./RangeCalendar");
}, 30_000);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.localStorage.removeItem(`openrum-analysis-context:${projectId}`);
  window.history.replaceState({}, "", "/");
});

describe("analysis environment filter", () => {
  it("uses the shared select and clears the environment for 全部环境", async () => {
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => undefined;
    Element.prototype.releasePointerCapture = () => undefined;
    Element.prototype.scrollIntoView = () => undefined;
    const user = userEvent.setup();
    const update = vi.fn();
    render(
      <AnalysisContextProvider
        value={{
          projectId,
          from: new Date("2026-09-11T09:28:00.000Z"),
          to: new Date("2026-09-12T09:28:00.000Z"),
          environment: "production",
          update,
        }}
      >
        <AnalysisEnvironmentFilter />
      </AnalysisContextProvider>,
    );

    const trigger = screen.getByRole("combobox", { name: "分析环境" });
    expect(trigger.getAttribute("data-slot")).toBe("select-trigger");
    expect(trigger.textContent).toContain("生产 · production");

    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "全部环境" }));

    expect(update).toHaveBeenCalledWith({ environment: undefined });
  });
});

describe("analysis time filter", () => {
  it("opens on the presets beside the calendar and applies a relative range", async () => {
    const user = userEvent.setup();
    const update = vi.fn();
    renderFilter(update);

    await user.click(screen.getByRole("button", { name: /选择时间范围，当前为/ }));

    const presets = screen.getByRole("group", { name: "快捷时间范围" });
    expect(within(presets).getAllByRole("button")).toHaveLength(15);
    expect(within(presets).getByRole("button", { name: "上周的今天" })).toBeTruthy();
    expect(within(presets).getByRole("button", { name: "本月" })).toBeTruthy();
    // One panel: the calendar is there from the start, with no second step to reach it.
    await waitFor(() => expect(document.querySelector('[data-slot="calendar"]')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(document.querySelectorAll('input[type="time"]')).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "最近 5 分钟" }));

    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    expect(update).toHaveBeenCalledWith({ timePreset: "5m" });
    expect(screen.queryByRole("group", { name: "快捷时间范围" })).toBeNull();
  });

  it("previews a preset under the pointer and applies a custom range only once edited", async () => {
    const user = userEvent.setup();
    const update = vi.fn();
    renderFilter(update);

    await user.click(screen.getByRole("button", { name: /选择时间范围，当前为/ }));
    await waitFor(() => expect(document.querySelector('[data-slot="calendar"]')).toBeTruthy(), {
      timeout: 5000,
    });
    const apply = screen.getByRole("button", { name: "应用时间" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);

    await user.hover(screen.getByRole("button", { name: "最近 7 天" }));
    expect(screen.getByText("预览")).toBeTruthy();
    expect(update).not.toHaveBeenCalled();

    fireEvent.change(document.getElementById("analysis-range-from-time")!, {
      target: { value: "00:00" },
    });
    expect(apply.disabled).toBe(false);
    await user.click(apply);
    expect(update).toHaveBeenCalledWith({ from: expect.any(Date), to: expect.any(Date) });
  });

  it("keeps the presets first on a phone and opens the calendar from one row", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    );
    const user = userEvent.setup();
    renderFilter(vi.fn());

    await user.click(screen.getByRole("button", { name: /选择时间范围，当前为/ }));
    expect(screen.getByRole("group", { name: "快捷时间范围" })).toBeTruthy();
    expect(document.querySelector('[data-slot="calendar"]')).toBeNull();

    await user.click(screen.getByRole("button", { name: "自定义日期和时间" }));
    await waitFor(() => expect(document.querySelector('[data-slot="calendar"]')).toBeTruthy(), {
      timeout: 5000,
    });
    expect(document.querySelectorAll(".rdp-month")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "快捷时间范围" }));
    expect(screen.getByRole("group", { name: "快捷时间范围" })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("resolves yesterday as the previous local calendar day", async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, "", `/projects/${projectId}/overview`);
    render(<ContextProbe />);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    await user.click(screen.getByRole("button", { name: /选择时间范围，当前为/ }));
    await user.click(screen.getByRole("button", { name: "昨天" }));

    const search = new URL(window.location.href).searchParams;
    expect(search.get("timePreset")).toBe("yesterday");
    expect(search.has("from")).toBe(false);
    expect(search.has("to")).toBe(false);
    expect(screen.getByTestId("range-from").textContent).toBe(yesterday.toISOString());
    expect(screen.getByTestId("range-to").textContent).toBe(today.toISOString());
  });

  it("refreshes a rolling dashboard on five-minute boundaries", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-30T10:00:10.000Z"));
    window.history.replaceState(
      {},
      "",
      `/projects/${projectId}/overview?from=2026-09-30T03%3A00%3A00.000Z&to=2026-09-30T09%3A00%3A00.000Z&timePreset=6h`,
    );
    render(<ContextProbe />);

    // An old link's stale from/to give way to the preset, which the URL then keeps by name.
    expect(screen.getByTestId("range-label").textContent).toMatch(/^最近 6 小时/);
    expect(screen.getByTestId("range-to").textContent).toBe("2026-09-30T10:01:00.000Z");
    expect(window.location.search).toBe("?timePreset=6h");

    act(() => vi.advanceTimersByTime(50_100));
    expect(screen.getByTestId("range-label").textContent).toMatch(/^最近 6 小时/);
    expect(screen.getByTestId("range-to").textContent).toBe("2026-09-30T10:01:00.000Z");
    act(() => vi.advanceTimersByTime(4 * 60_000));
    expect(screen.getByTestId("range-to").textContent).toBe("2026-09-30T10:06:00.000Z");
    expect(window.location.search).toBe("?timePreset=6h");
  });

  it("keeps one-minute updates on other analysis pages", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-30T10:00:10.000Z"));
    window.history.replaceState({}, "", `/projects/${projectId}/logs?timePreset=24h`);
    render(<ContextProbe />);
    act(() => vi.advanceTimersByTime(50_100));
    expect(screen.getByTestId("range-to").textContent).toBe("2026-09-30T10:02:00.000Z");
  });

  it("keeps an explicit custom window fixed as time passes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-30T10:00:10.000Z"));
    window.history.replaceState(
      {},
      "",
      `/projects/${projectId}/overview?from=2026-09-30T04%3A00%3A00.000Z&to=2026-09-30T10%3A00%3A00.000Z&timePreset=6h`,
    );
    render(<ContextProbe />);

    expect(screen.getByTestId("range-label").textContent).toBe("最近 6 小时");
    fireEvent.click(screen.getByRole("button", { name: "Apply custom range" }));
    expect(screen.getByTestId("range-label").textContent).toMatch(/^自定义.+–.+/);
    act(() => vi.advanceTimersByTime(6 * 60_000));
    expect(screen.getByTestId("range-to").textContent).toBe("2026-09-30T10:00:00.000Z");
    expect(new URL(window.location.href).searchParams.has("timePreset")).toBe(false);
  });
});

function ContextProbe() {
  const context = useAnalysisContextState(project, true);
  if (!context) return null;
  return (
    <>
      <span data-testid="range-from">{context.from.toISOString()}</span>
      <span data-testid="range-to">{context.to.toISOString()}</span>
      <span data-testid="range-label">
        <AnalysisContextControls context={context} />
      </span>
      <button
        type="button"
        onClick={() =>
          context.update({
            from: new Date("2026-09-30T04:00:00.000Z"),
            to: new Date("2026-09-30T10:00:00.000Z"),
          })
        }
      >
        Apply custom range
      </button>
    </>
  );
}

function renderFilter(update: (patch: { from?: Date; to?: Date; environment?: string }) => void) {
  return render(
    <AnalysisContextControls
      context={{
        projectId,
        from: new Date("2026-09-11T09:28:00.000Z"),
        to: new Date("2026-09-12T09:28:00.000Z"),
        environment: "production",
        update,
      }}
    />,
  );
}
