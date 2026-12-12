import { languageUrl, locale } from "./index";

export function LanguageSwitcher() {
  const next = locale === "zh" ? "en" : "zh";
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      lang={next}
      onClick={() =>
        window.location.assign(
          languageUrl(new URL(window.location.href), next, () => window.localStorage),
        )
      }
    >
      {next === "zh" ? "中文" : "English"}
    </button>
  );
}
