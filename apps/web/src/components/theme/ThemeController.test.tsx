// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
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
    expect(screen.queryByRole("button", { name: "Amber Dark", hidden: true })).toBeNull();

    const choose = async (name: string) => {
      await user.click(screen.getByRole("button", { name: /^切换主题，当前为/ }));
      const panel = within(screen.getByRole("dialog"));
      expect(panel.queryByRole("button", { name: "跟随系统" })).toBeNull();
      await user.click(panel.getByRole("button", { name }));
    };

    await choose("Amber Dark");
    expect(document.documentElement.dataset.theme).toBe("amber-dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem("openrum-theme")).toBe("amber-dark");
    expect(screen.getByRole("button", { name: "切换主题，当前为 Amber Dark" })).toBeTruthy();

    await choose("Amber Light");
    expect(document.documentElement.dataset.theme).toBe("amber-light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    await choose("Coral Dark");
    expect(document.documentElement.dataset.theme).toBe("coral-dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    await choose("Coral Light");
    expect(document.documentElement.dataset.theme).toBe("coral-light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    await choose("Lime Dark");
    expect(document.documentElement.dataset.theme).toBe("lime-dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    await choose("Lime Light");
    expect(document.documentElement.dataset.theme).toBe("lime-light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    await choose("dracula");
    expect(document.documentElement.dataset.theme).toBe("dracula");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem("openrum-theme")).toBe("dracula");

    await choose("cupcake");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    await choose("DaisyUI Light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(window.localStorage.getItem("openrum-theme")).toBe("light");
    expect(screen.getByRole("button", { name: "切换主题，当前为 DaisyUI Light" })).toBeTruthy();

    await choose("DaisyUI Dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    await choose("Vercel Dark");
    expect(document.documentElement.dataset.theme).toBe("vercel-dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem("openrum-theme")).toBe("vercel-dark");

    await choose("Vercel Light");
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
    const names = within(screen.getByRole("dialog"))
      .getAllByRole("button")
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
