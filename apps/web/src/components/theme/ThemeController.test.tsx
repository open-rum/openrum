// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeController } from "./ThemeController";
import { ThemeProvider } from "./ThemeProvider";
import { sweepTheme } from "./themeSweep";

vi.mock("./themeSweep", () => ({
  sweepTheme: vi.fn((change: () => void) => change()),
}));

describe("ThemeController", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.mocked(sweepTheme).mockClear();
    window.localStorage.clear();
    document.documentElement.className = "";
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    );
  });

  it("changes mode and palette independently and returns focus after dismissal", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeController />
      </ThemeProvider>,
    );
    const trigger = screen.getByRole("button", { name: /^切换主题/ });
    await user.click(trigger);
    await user.click(screen.getByText("深色"));
    expect(document.documentElement.dataset.theme).toBe("amber-dark");
    expect(sweepTheme).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("radio", { name: "DaisyUI" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    await user.click(screen.getByRole("radio", { name: "Cobalt" }));
    expect(document.documentElement.dataset.theme).toBe("blue-dark");
    expect(sweepTheme).toHaveBeenCalledTimes(1);
    await user.click(screen.getByText("浅色"));
    expect(window.localStorage.getItem("openrum-theme")).toBe("blue-light");
    expect(sweepTheme).toHaveBeenCalledTimes(2);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("lets a user shuffle repeatedly and undo the preview without a ripple or a save", async () => {
    localStorage.setItem("openrum-theme", "blue-dark");
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeController />
      </ThemeProvider>,
    );
    await user.click(screen.getByRole("button", { name: /^切换主题/ }));
    await user.click(screen.getByRole("button", { name: "随机" }));
    await user.click(screen.getByRole("button", { name: "换一个" }));
    expect(document.documentElement.dataset.theme).toBe("custom-preview");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    await user.click(screen.getByRole("button", { name: "取消预览" }));
    expect(document.documentElement.dataset.theme).toBe("blue-dark");
    expect(sweepTheme).not.toHaveBeenCalled();
    expect(localStorage.getItem("openrum-custom-themes")).toBeNull();
  });
});
