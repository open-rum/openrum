import { sweepFrom, sweepPage, type SWEEP } from "../../vendor/liquid-glass/glass-sweep";

type Theme = "light" | "dark";

const tune = {
  look: "band",
  gather: 620,
  hold: 1,
  strike: 1,
  snap: 440,
  release: 220,
  run: 2700,
  tight: 28,
  curve: 0.12,
  alpha: 1.1,
  brightness: 1.15,
  dim: 1.15,
  swell: 0.15,
  tones: 0,
  soft: 1.2,
  dusk: 0.09,
} satisfies Partial<typeof SWEEP>;

// The two cosine palettes from the Liquid Glass docs theme button.
const palettes: Record<Theme, (typeof SWEEP)["palette"]> = {
  dark: {
    a: [0.6845, 0.4668, 0.5485],
    b: [0.3523, 0.3275, 0.4449],
    c: [0.5, 0.5, 0.5],
    d: [0.8777, 0.2144, 0.525],
  },
  light: {
    a: [0.2145, 0.5587, 0.8347],
    b: [0.258, 0.2285, 0.173],
    c: [0.5, 0.5, 0.5],
    d: [0.3511, 0.9302, 0.6401],
  },
};

export function sweepTheme(button: HTMLButtonElement, theme: Theme, change: () => void) {
  const { at, keep, above } = sweepFrom(button, "center");
  return sweepPage({
    at,
    keep,
    above,
    from: "top",
    colors: null,
    tune: { ...tune, palette: palettes[theme] },
    work: Promise.resolve(),
    change,
  });
}
