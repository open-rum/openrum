export const languages = [
  { code: "zh", label: "中文", format: "zh-CN" },
  { code: "en", label: "English", format: "en-US" },
] as const;
export type Locale = (typeof languages)[number]["code"];

const storageKey = "openrum-language";
function valid(value: string | null): value is Locale {
  return languages.some(({ code }) => code === value);
}

function rememberLocale(locale: Locale, storage: () => Storage) {
  try {
    storage().setItem(storageKey, locale);
  } catch {
    // The URL still carries the choice when storage is unavailable.
  }
}

export function resolveLocale(search: string, browser: string, storage: () => Storage): Locale {
  const lang = new URLSearchParams(search).get("lang");
  if (valid(lang)) {
    rememberLocale(lang, storage);
    return lang;
  }
  try {
    const stored = storage().getItem(storageKey);
    if (valid(stored)) return stored;
  } catch {
    // Private browsing may block storage.
  }
  return /^zh/i.test(browser) ? "zh" : "en";
}

export function languageUrl(url: URL, next: Locale, storage: () => Storage) {
  const target = new URL(url);
  rememberLocale(next, storage);
  target.searchParams.set("lang", next);
  return target.href;
}

export const locale =
  typeof window === "undefined"
    ? "zh"
    : resolveLocale(
        window.location.search,
        navigator.languages?.[0] || navigator.language,
        () => window.localStorage,
      );
export const formatLocale = languages.find(({ code }) => code === locale)!.format;
if (typeof document !== "undefined") document.documentElement.lang = formatLocale;

// Navigation, presets and Intl formatters are created at module scope. Resolve
// their language before loading consumers, and start a fresh document on switch.
type Messages = Record<string, string>;
type Common = typeof import("./en/common").default;
type Args<
  K extends string,
  Acc extends unknown[] = [],
> = K extends `${string}{${Acc["length"]}}${string}` ? Args<K, [...Acc, unknown]> : Acc;

const common = locale === "en" ? (await import("./en/common")).default : undefined;

function createTranslator<T extends Messages>(english: Messages | undefined) {
  function known(text: string) {
    if (english && Object.hasOwn(english, text)) return english[text];
    if (common && Object.hasOwn(common, text)) return common[text as keyof Common];
    return text;
  }
  function translate<K extends keyof T & string>(key: K, ...values: Args<K>): string {
    const text = known(key);
    if (!values.length) return text;
    // English counts can supply both noun forms, e.g. {0:project|projects}.
    // Resolve them in the same pass so inserted user text is never interpreted.
    return text.replace(
      /\{(\d+)(?::([^{}|]+)\|([^{}|]+))?\}/g,
      (_, index: string, one?: string, many?: string) => {
        const value = String(values[Number(index)]);
        if (!one || !many) return value;
        return value + " " + (value === "1" ? one : many);
      },
    );
  }
  return Object.assign(translate, { known });
}

// Keep the import behind a compile-time guard so production emits no demo dictionary.
type Demo = typeof import("../demo/en").default;
const demo =
  (import.meta.env.DEV || import.meta.env.VITE_DEMO_MODE === "true") && locale === "en"
    ? (await import("../demo/en")).default
    : undefined;
export const tr = createTranslator<Common & Demo>(demo);

// Route-specific dictionaries follow the existing lazy route boundaries.
export async function translator<T extends Messages>(load: () => Promise<{ default: T }>) {
  return createTranslator<Common & T>(locale === "en" ? (await load()).default : undefined);
}
