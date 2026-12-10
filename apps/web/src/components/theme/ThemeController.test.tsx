// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeController } from "./ThemeController";
import { ThemeProvider } from "./ThemeProvider";

describe("ThemeController", () => {
  beforeEach(() => {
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

  it("applies and remembers a daisyUI theme, and offers no system option", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeController />
      </ThemeProvider>,
    );
    expect(screen.getByRole("button", { name: "切换主题，当前为 Amber Light" })).toBeTruthy();
    expect(document.documentElement.dataset.theme).toBe("amber-light");

    await user.click(screen.getByRole("button", { name: "Amber Dark", hidden: true }));
    expect(document.documentElement.dataset.theme).toBe("amber-dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem("openrum-theme")).toBe("amber-dark");
    expect(screen.getByRole("button", { name: "切换主题，当前为 Amber Dark" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Amber Light", hidden: true }));
    expect(document.documentElement.dataset.theme).toBe("amber-light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Coral Dark", hidden: true }));
    expect(document.documentElement.dataset.theme).toBe("coral-dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    await user.click(screen.getByRole("button", { name: "Coral Light", hidden: true }));
    expect(document.documentElement.dataset.theme).toBe("coral-light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Lime Dark", hidden: true }));
    expect(document.documentElement.dataset.theme).toBe("lime-dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    await user.click(screen.getByRole("button", { name: "Lime Light", hidden: true }));
    expect(document.documentElement.dataset.theme).toBe("lime-light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    await user.click(screen.getByRole("button", { name: "dracula", hidden: true }));
    expect(document.documentElement.dataset.theme).toBe("dracula");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem("openrum-theme")).toBe("dracula");

    await user.click(screen.getByRole("button", { name: "cupcake", hidden: true }));
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    expect(screen.queryByRole("button", { name: "跟随系统", hidden: true })).toBeNull();

    await user.click(screen.getByRole("button", { name: "DaisyUI Light", hidden: true }));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(window.localStorage.getItem("openrum-theme")).toBe("light");
    expect(screen.getByRole("button", { name: "切换主题，当前为 DaisyUI Light" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "DaisyUI Dark", hidden: true }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    await user.click(screen.getByRole("button", { name: "Vercel Dark", hidden: true }));
    expect(document.documentElement.dataset.theme).toBe("vercel-dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem("openrum-theme")).toBe("vercel-dark");

    await user.click(screen.getByRole("button", { name: "Vercel Light", hidden: true }));
    expect(document.documentElement.dataset.theme).toBe("vercel-light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("lists the default pair first and daisyUI's light and dark after the sixth theme", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeController />
      </ThemeProvider>,
    );
    await user.click(screen.getByRole("button", { name: "切换主题，当前为 Amber Light" }));
    const names = screen
      .getAllByRole("button", { hidden: true })
      .filter((button) => button.hasAttribute("aria-pressed"))
      .map((button) => button.textContent);
    expect(names.slice(0, 16)).toEqual([
      "Amber Light",
      "Amber Dark",
      "Coral Light",
      "Coral Dark",
      "Vercel Light",
      "Vercel Dark",
      "DaisyUI Light",
      "DaisyUI Dark",
      "Lime Light",
      "Lime Dark",
      "Slack Light",
      "Slack Dark",
      "Notion Light",
      "Notion Dark",
      "Linear Light",
      "Linear Dark",
    ]);
  });
});
