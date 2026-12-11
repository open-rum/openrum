export {};

type Theme = "light" | "dark";

const root = document.documentElement;
const storageKey = "starlight-theme";
const system = matchMedia("(prefers-color-scheme: light)");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const toggleSelector = "button[data-docs-theme-toggle]";

function apply(theme: Theme) {
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelectorAll(toggleSelector).forEach((button) => {
    button.setAttribute("aria-pressed", String(theme === "dark"));
  });
}

function followPreference(preference: string | null | undefined) {
  const explicit = preference === "light" || preference === "dark";
  root.dataset.docsThemePreference = explicit ? preference : "auto";
  apply(explicit ? preference : system.matches ? "light" : "dark");
}

async function toggle(button: HTMLButtonElement) {
  const theme = root.dataset.theme === "dark" ? "light" : "dark";
  const change = () => {
    followPreference(theme);
    try {
      localStorage.setItem(storageKey, theme);
    } catch {
      // The current page still switches when storage is unavailable.
    }
  };

  if (!reducedMotion.matches && typeof document.startViewTransition === "function") {
    try {
      const { sweepTheme } = await import("./page-sweep");
      if (sweepTheme(button, theme, change)) return;
    } catch {
      // The theme remains available when the renderer cannot load.
    }
  }
  change();
}

followPreference(root.dataset.docsThemePreference);
system.addEventListener("change", () => {
  if (root.dataset.docsThemePreference === "auto") followPreference("auto");
});
window.addEventListener("storage", (event) => {
  if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) {
    followPreference(event.newValue);
  }
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    try {
      followPreference(localStorage.getItem(storageKey));
    } catch {
      // Retain the current page's choice.
    }
  }
});

document.querySelectorAll<HTMLButtonElement>(toggleSelector).forEach((button) => {
  button.addEventListener("click", () => void toggle(button));
});
