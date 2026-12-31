import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  THEME_PAIRS,
  themePair,
  type DaisyTheme,
  type ThemeMode,
} from "@/components/daisy/daisyTheme";
import {
  CUSTOM_THEME_STYLE_ID,
  CUSTOM_THEMES_STORAGE_KEY,
  MAX_CUSTOM_THEMES,
  createCustomTheme,
  customThemesCss,
  inMode,
  isCustomThemeId,
  parseCustomThemes,
  randomThemeVars,
  type CustomTheme,
  type CustomThemeId,
} from "./customThemes";

/**
 * Any daisyUI theme, or a custom theme added in this browser. The Console no longer follows
 * the operating system's appearance.
 */
export type Theme = DaisyTheme | CustomThemeId;

type ThemeContextValue = {
  theme: Theme;
  /** Whether the theme in effect is light or dark. */
  resolvedTheme: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  /** The theme in effect, written to `<html data-theme>`. */
  daisyTheme: Theme;
  setTheme: (theme: Theme) => void;
  customThemes: CustomTheme[];
  /** Whether a random theme is being tried out (shown, not saved). */
  previewing: boolean;
  /** Shows a new random theme without saving it; any theme choice ends the preview. */
  previewRandomTheme: () => void;
  cancelPreview: () => void;
  /**
   * Saves the theme being tried out, or a new random one, and switches to it; false when
   * the list is full.
   */
  addCustomTheme: () => boolean;
  removeCustomTheme: (id: CustomThemeId) => void;
};

const STORAGE_KEY = "openrum-theme";
/** The `data-theme` of a random theme being tried out; it is never stored. */
const PREVIEW_ID = "custom-preview";
// A separate snapshot keeps the saved palette immutable and avoids a flash on reload.
const ACTIVE_CUSTOM_KEY = "openrum-active-custom-theme";
const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStorage(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable in hardened or private browser contexts.
  }
}

function getStoredCustomThemes() {
  return parseCustomThemes(readStorage(CUSTOM_THEMES_STORAGE_KEY));
}

// A value that is not a daisyUI theme or a stored custom theme, including the retired
// "system", reads as the default.
function getStoredTheme(customThemes: CustomTheme[]): Theme {
  const stored = readStorage(STORAGE_KEY);
  const pair = themePair(stored);
  if (stored === pair.dark || stored === pair.light) return stored;
  if (isCustomThemeId(stored) && customThemes.some((item) => item.id === stored)) return stored;
  return THEME_PAIRS[0].light;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [customThemes, setCustomThemes] = useState<CustomTheme[]>(getStoredCustomThemes);
  const [theme, setThemeState] = useState<Theme>(() => getStoredTheme(customThemes));
  const [preview, setPreview] = useState<{
    palette: ReturnType<typeof randomThemeVars>;
    mode: ThemeMode;
  } | null>(null);
  const previewPalette = preview?.palette;
  const daisyTheme: Theme = preview ? PREVIEW_ID : theme;
  const custom = customThemes.find((item) => item.id === theme);
  const [customMode, setCustomMode] = useState(() => {
    const active = parseCustomThemes(readStorage(ACTIVE_CUSTOM_KEY))[0];
    return active && active.id === theme ? active.colorScheme : custom?.colorScheme;
  });
  const resolvedTheme: ThemeMode =
    preview?.mode ??
    (custom
      ? (customMode ?? custom.colorScheme)
      : themePair(theme).dark === theme
        ? "dark"
        : "light");

  // Every custom theme gets its rule, so the menu's swatches can preview them all.
  // index.html writes the selected one into the same element before first paint.
  useLayoutEffect(() => {
    let style = document.getElementById(CUSTOM_THEME_STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = CUSTOM_THEME_STYLE_ID;
      document.head.append(style);
    }
    style.textContent = customThemesCss(
      previewPalette
        ? [...customThemes, { id: PREVIEW_ID, name: "", ...previewPalette }]
        : customThemes,
    );
  }, [customThemes, previewPalette]);

  const selectTheme = useCallback(
    (nextTheme: Theme, mode = resolvedTheme) => {
      const saved = customThemes.find((item) => item.id === nextTheme);
      if (saved || isCustomThemeId(theme)) {
        const override = saved && saved.colorScheme !== mode ? [inMode(saved, mode)] : [];
        writeStorage(ACTIVE_CUSTOM_KEY, JSON.stringify(override));
      }
      setCustomMode(mode);
      writeStorage(STORAGE_KEY, nextTheme);
      setThemeState(nextTheme);
      setPreview(null);
    },
    [customThemes, resolvedTheme, theme],
  );

  const saveCustomThemes = useCallback((next: CustomTheme[]) => {
    writeStorage(CUSTOM_THEMES_STORAGE_KEY, JSON.stringify(next));
    setCustomThemes(next);
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", resolvedTheme === "dark");
    root.dataset.theme = daisyTheme;
    root.style.colorScheme = resolvedTheme;
    const canvas = getComputedStyle(root).getPropertyValue("--ds-canvas").trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", canvas);
  }, [daisyTheme, resolvedTheme, preview]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      resolvedTheme,
      daisyTheme,
      setTheme: selectTheme,
      setMode(mode) {
        if (preview) setPreview({ ...preview, mode });
        else if (custom) selectTheme(custom.id, mode);
        else selectTheme(themePair(theme)[mode]);
      },
      customThemes,
      previewing: preview !== null,
      cancelPreview() {
        setPreview(null);
      },
      previewRandomTheme() {
        setPreview({ palette: randomThemeVars(), mode: resolvedTheme });
      },
      addCustomTheme() {
        if (customThemes.length >= MAX_CUSTOM_THEMES) return false;
        const created = createCustomTheme(customThemes);
        const added = inMode({ ...created, ...preview?.palette }, resolvedTheme);
        saveCustomThemes([...customThemes, added]);
        selectTheme(added.id);
        return true;
      },
      removeCustomTheme(id) {
        saveCustomThemes(customThemes.filter((item) => item.id !== id));
        if (theme === id) selectTheme(THEME_PAIRS[0][resolvedTheme]);
      },
    }),
    [
      custom,
      customThemes,
      daisyTheme,
      preview,
      resolvedTheme,
      saveCustomThemes,
      selectTheme,
      theme,
    ],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used inside ThemeProvider");
  return context;
}
