import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { LanguagesIcon } from "lucide-react";
import { languageUrl, locale } from "./index";

export function LanguageSwitcher({ menuItem = false }: { menuItem?: boolean }) {
  const next = locale === "zh" ? "en" : "zh";
  const label = next === "zh" ? "中文" : "English";
  function switchLanguage() {
    window.location.assign(
      languageUrl(new URL(window.location.href), next, () => window.localStorage),
    );
  }

  if (menuItem) {
    return (
      <DropdownMenuItem lang={next} onSelect={switchLanguage}>
        <LanguagesIcon aria-hidden="true" />
        {label}
      </DropdownMenuItem>
    );
  }

  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      aria-label={label}
      lang={next}
      onClick={switchLanguage}
    >
      <span>{label}</span>
    </button>
  );
}
