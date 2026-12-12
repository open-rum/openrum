import { LanguagesIcon } from "lucide-react";
import { languageUrl, locale } from "./index";

export function LanguageSwitcher({ sidebar = false }: { sidebar?: boolean }) {
  const next = locale === "zh" ? "en" : "zh";
  const label = next === "zh" ? "中文" : "English";
  return (
    <button
      type="button"
      className={sidebar ? "nav-item" : "btn btn-ghost btn-sm"}
      aria-label={label}
      title={sidebar ? label : undefined}
      lang={next}
      onClick={() =>
        window.location.assign(
          languageUrl(new URL(window.location.href), next, () => window.localStorage),
        )
      }
    >
      {sidebar && <LanguagesIcon size={17} aria-hidden="true" />}
      <span>{label}</span>
    </button>
  );
}
