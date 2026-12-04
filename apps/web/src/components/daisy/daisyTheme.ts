/** Console themes: custom brand themes alongside daisyUI’s built-in themes. */
export const DAISY_THEMES = [
  "light",
  "dark",
  "amber-light",
  "amber-dark",
  "coral-light",
  "coral-dark",
  "lime-light",
  "lime-dark",
  "cupcake",
  "bumblebee",
  "emerald",
  "corporate",
  "synthwave",
  "retro",
  "cyberpunk",
  "valentine",
  "halloween",
  "garden",
  "forest",
  "aqua",
  "lofi",
  "pastel",
  "fantasy",
  "wireframe",
  "black",
  "luxury",
  "dracula",
  "cmyk",
  "autumn",
  "business",
  "acid",
  "lemonade",
  "night",
  "coffee",
  "winter",
  "dim",
  "nord",
  "sunset",
  "caramellatte",
  "abyss",
  "silk",
] as const;

export type DaisyTheme = (typeof DAISY_THEMES)[number];

/** The themes daisyUI marks `color-scheme: dark`; they turn on the Console's dark variants. */
export const DARK_DAISY_THEMES: ReadonlySet<DaisyTheme> = new Set([
  "dark",
  "amber-dark",
  "coral-dark",
  "lime-dark",
  "synthwave",
  "halloween",
  "forest",
  "aqua",
  "black",
  "luxury",
  "dracula",
  "business",
  "night",
  "coffee",
  "dim",
  "sunset",
  "abyss",
]);

export function isDaisyTheme(value: string | null): value is DaisyTheme {
  return DAISY_THEMES.includes(value as DaisyTheme);
}

const THEME_LABELS: Partial<Record<DaisyTheme, string>> = {
  "amber-light": "Amber Light",
  "amber-dark": "Amber Dark",
  "coral-light": "Coral Light",
  "coral-dark": "Coral Dark",
  "lime-light": "Lime Light",
  "lime-dark": "Lime Dark",
};

export function themeLabel(theme: string): string {
  return THEME_LABELS[theme as DaisyTheme] ?? theme;
}
