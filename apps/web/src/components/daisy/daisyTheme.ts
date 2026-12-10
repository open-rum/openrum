/**
 * Console themes in menu order: the default Amber pair, Coral and Vercel, then daisyUI's own
 * light and dark (kept under their daisyUI ids so stored choices still load), then Lime,
 * Slack, Notion and Linear, then daisyUI's other built-in themes.
 */
export const DAISY_THEMES = [
  "amber-light",
  "amber-dark",
  "coral-light",
  "coral-dark",
  "vercel-light",
  "vercel-dark",
  "light",
  "dark",
  "lime-light",
  "lime-dark",
  "slack-light",
  "slack-dark",
  "notion-light",
  "notion-dark",
  "linear-light",
  "linear-dark",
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

/** The theme a browser without a stored choice starts on; index.html repeats it. */
export const DEFAULT_DAISY_THEME: DaisyTheme = "amber-light";

/** The themes daisyUI marks `color-scheme: dark`; they turn on the Console's dark variants. */
export const DARK_DAISY_THEMES: ReadonlySet<DaisyTheme> = new Set([
  "dark",
  "amber-dark",
  "coral-dark",
  "lime-dark",
  "vercel-dark",
  "slack-dark",
  "notion-dark",
  "linear-dark",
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
  light: "DaisyUI Light",
  dark: "DaisyUI Dark",
  "amber-light": "Amber Light",
  "amber-dark": "Amber Dark",
  "coral-light": "Coral Light",
  "coral-dark": "Coral Dark",
  "lime-light": "Lime Light",
  "lime-dark": "Lime Dark",
  "vercel-light": "Vercel Light",
  "vercel-dark": "Vercel Dark",
  "slack-light": "Slack Light",
  "slack-dark": "Slack Dark",
  "notion-light": "Notion Light",
  "notion-dark": "Notion Dark",
  "linear-light": "Linear Light",
  "linear-dark": "Linear Dark",
};

export function themeLabel(theme: string): string {
  return THEME_LABELS[theme as DaisyTheme] ?? theme;
}
