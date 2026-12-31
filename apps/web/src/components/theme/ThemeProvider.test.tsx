// @vitest-environment jsdom

import { useEffect } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, useTheme } from "./ThemeProvider";

let api: ReturnType<typeof useTheme> | null = null;
function State() {
  const context = useTheme();
  useEffect(() => {
    api = context;
  });
  const { theme, resolvedTheme } = context;
  return <span data-testid="state">{`${theme}/${resolvedTheme}`}</span>;
}

function renderWith(stored: string | null, systemDark = false) {
  if (stored) window.localStorage.setItem("openrum-theme", stored);
  // The operating system's appearance must not matter any more.
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({
      matches: systemDark,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  );
  render(
    <ThemeProvider>
      <State />
    </ThemeProvider>,
  );
  return screen.getByTestId("state").textContent;
}

describe("ThemeProvider", () => {
  afterEach(cleanup);
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.className = "";
    delete document.documentElement.dataset.theme;
  });

  it("starts on Amber Light and ignores a dark operating system", () => {
    expect(renderWith(null, true)).toBe("amber-light/light");
    expect(document.documentElement.dataset.theme).toBe("amber-light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("reads the retired system setting as the default", () => {
    expect(renderWith("system", true)).toBe("amber-light/light");
    cleanup();
    window.localStorage.clear();
    // acid was removed from the menu; a stored choice falls back the same way.
    expect(renderWith("acid")).toBe("amber-light/light");
  });

  it("restores the brand light and dark themes with matching color-scheme", () => {
    const cases: Array<[string, "light" | "dark"]> = [
      ["amber-light", "light"],
      ["amber-dark", "dark"],
      ["lime-light", "light"],
      ["lime-dark", "dark"],
      ["vercel-light", "light"],
      ["vercel-dark", "dark"],
      ["silk-light", "light"],
      ["silk-dark", "dark"],
      ["lofi-light", "light"],
      ["lofi-dark", "dark"],
      ["blue-light", "light"],
      ["blue-dark", "dark"],
      // daisyUI's own light and dark keep their ids, so a stored choice still loads.
      ["light", "light"],
      ["dark", "dark"],
    ];
    for (const [name, mode] of cases) {
      cleanup();
      window.localStorage.clear();
      document.documentElement.className = "";
      delete document.documentElement.dataset.theme;
      expect(renderWith(name)).toBe(`${name}/${mode}`);
      expect(document.documentElement.classList.contains("dark")).toBe(mode === "dark");
      expect(document.documentElement.style.colorScheme).toBe(mode);
    }
    act(() => api!.setTheme("light"));
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(window.localStorage.getItem("openrum-theme")).toBe("light");
  });

  it.each(["rose-light", "linear-dark", "nord", "forest", "custom-123", "citrus"])(
    "falls back without deleting stored preferences for %s",
    (stored) => {
      window.localStorage.setItem("openrum-custom-themes", "[]");
      expect(renderWith(stored)).toBe("amber-light/light");
      expect(window.localStorage.getItem("openrum-custom-themes")).toBe("[]");
      expect(window.localStorage.getItem("openrum-theme")).toBe(stored);
    },
  );
  it("adds and removes custom themes and remembers the selected one", () => {
    renderWith(null);
    act(() => void api!.addCustomTheme());
    const added = api!.customThemes[0];
    expect(added.name).toBe("自定义 1");
    expect(document.documentElement.dataset.theme).toBe(added.id);
    expect(window.localStorage.getItem("openrum-theme")).toBe(added.id);
    expect(document.documentElement.classList.contains("dark")).toBe(added.colorScheme === "dark");
    expect(document.getElementById("openrum-custom-themes")?.textContent).toContain(added.id);

    // A fresh start restores it from storage.
    cleanup();
    expect(renderWith(null)).toBe(`${added.id}/${added.colorScheme}`);

    act(() => api!.removeCustomTheme(added.id));
    expect(api!.customThemes).toEqual([]);
    expect(document.documentElement.dataset.theme).toBe("amber-light");
  });

  it("falls back to the default when the stored custom theme is gone", () => {
    expect(renderWith("custom-deadbeef")).toBe("amber-light/light");
  });

  it("tries out a random theme without saving it, then keeps it on add", () => {
    renderWith("lime-dark");
    act(() => api!.previewRandomTheme());
    expect(api!.previewing).toBe(true);
    expect(document.documentElement.dataset.theme).toBe("custom-preview");
    expect(window.localStorage.getItem("openrum-theme")).toBe("lime-dark");
    expect(window.localStorage.getItem("openrum-custom-themes")).toBeNull();
    const shown = document.getElementById("openrum-custom-themes")?.textContent ?? "";

    act(() => void api!.addCustomTheme());
    const added = api!.customThemes[0];
    expect(api!.previewing).toBe(false);
    expect(document.documentElement.dataset.theme).toBe(added.id);
    // The saved theme is the one that was on screen, not a new draw.
    expect(shown).toContain(`--color-primary:${added.vars["--color-primary"]}`);
  });

  it("ends a preview when a theme is chosen", () => {
    renderWith("lime-dark");
    act(() => api!.previewRandomTheme());
    act(() => api!.setTheme("lime-dark"));
    expect(api!.previewing).toBe(false);
    expect(document.documentElement.dataset.theme).toBe("lime-dark");
  });

  it("previews from a custom theme too, and a hold saves that preview as a new theme", () => {
    renderWith(null);
    act(() => void api!.addCustomTheme());
    const first = api!.customThemes[0];
    act(() => api!.previewRandomTheme());
    expect(document.documentElement.dataset.theme).toBe("custom-preview");
    const shown = document.getElementById("openrum-custom-themes")?.textContent ?? "";
    act(() => void api!.addCustomTheme());
    const [kept, second] = api!.customThemes;
    // The saved theme never changes; the new one is what was on screen.
    expect(kept).toEqual(first);
    expect(second.name).toBe("自定义 2");
    expect(document.documentElement.dataset.theme).toBe(second.id);
    expect(shown).toContain(`[data-theme="custom-preview"]{color-scheme:${second.colorScheme};`);
    expect(shown).toContain(`--color-primary:${second.vars["--color-primary"]}`);
  });

  it("keeps custom accents across mode changes and reloads without modifying saved colours", () => {
    renderWith("blue-dark");
    act(() => api!.previewRandomTheme());
    expect(api!.resolvedTheme).toBe("dark");
    act(() => void api!.addCustomTheme());
    const saved = api!.customThemes[0];
    const original = localStorage.getItem("openrum-custom-themes");
    act(() => api!.setMode("light"));
    expect(localStorage.getItem("openrum-custom-themes")).toBe(original);
    cleanup();
    expect(renderWith(null)).toBe(`${saved.id}/light`);
    const style = document.getElementById("openrum-custom-themes")!.textContent;
    expect(style).toContain(`--color-primary:${saved.vars["--color-primary"]}`);
    expect(
      getComputedStyle(document.documentElement).getPropertyValue("--color-base-100"),
    ).not.toBe(saved.vars["--color-base-100"]);
    act(() => api!.removeCustomTheme(saved.id));
    expect(localStorage.getItem("openrum-active-custom-theme")).not.toContain(saved.id);
  });

  it.each(["amber-light", "amber-dark"])(
    "provides both ripple frames before switching from %s",
    (initial) => {
      renderWith(initial);
      act(() => api!.previewRandomTheme());
      const root = document.documentElement;
      const style = document.getElementById("openrum-custom-themes")!;
      const base = () => getComputedStyle(root).getPropertyValue("--color-base-100");
      for (const saved of [false, true]) {
        if (saved) act(() => void api!.addCustomTheme());
        const before = style.textContent;
        const oldColor = base();
        const target = api!.resolvedTheme === "light" ? "dark" : "light";
        // The animation reuses the old CSS with the new document attributes.
        root.classList.toggle("dark");
        const frame = base();
        root.classList.toggle("dark");
        expect(frame).toBeTruthy();
        expect(frame).not.toBe(oldColor);
        act(() => api!.setMode(target));
        expect(style.textContent).toBe(before);
        expect(base()).toBe(frame);
      }
    },
  );
});
