// Keep the stored daisyUI names, including the unprefixed native pair.
export const THEME_PAIRS = [
  { name: "Amber", light: "amber-light", dark: "amber-dark" },
  { name: "Cobalt", light: "blue-light", dark: "blue-dark" },
  { name: "Lime", light: "lime-light", dark: "lime-dark" },
  { name: "Graphite", light: "vercel-light", dark: "vercel-dark" },
  { name: "Silk", light: "silk-light", dark: "silk-dark" },
  { name: "Lofi", light: "lofi-light", dark: "lofi-dark" },
  { name: "DaisyUI", light: "light", dark: "dark" },
] as const;

export type ThemeMode = "light" | "dark";
export type DaisyTheme = (typeof THEME_PAIRS)[number][ThemeMode];

export function themePair(theme: string | null) {
  return THEME_PAIRS.find((pair) => pair.light === theme || pair.dark === theme) ?? THEME_PAIRS[0];
}
