import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { LanguagesIcon } from "lucide-react";
import { useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { languages, languageUrl, locale, tr } from "./index";

export function LanguageSwitcher({ menuItem = false }: { menuItem?: boolean }) {
  const [open, setOpen] = useState(false);
  function switchLanguage(value: string) {
    const next = languages.find(({ code }) => code === value);
    if (!next || next.code === locale) return;
    window.location.assign(
      languageUrl(new URL(window.location.href), next.code, () => window.localStorage),
    );
  }

  if (menuItem) {
    return (
      <DropdownMenuItem
        className="justify-between py-1"
        textValue={tr("语言")}
        onSelect={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
      >
        <span className="flex items-center gap-1.5">
          <LanguagesIcon className="size-4" aria-hidden="true" />
          {tr("语言")}
        </span>
        <Select open={open} onOpenChange={setOpen} value={locale} onValueChange={switchLanguage}>
          <SelectTrigger size="sm" className="w-28" aria-label={tr("语言")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" className="min-w-28">
            {languages.map(({ code, label }) => (
              <SelectItem key={code} value={code} lang={code}>
                <span lang={code}>{label}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </DropdownMenuItem>
    );
  }

  const { code: next, label } = languages.find(({ code }) => code !== locale)!;
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      aria-label={label}
      lang={next}
      onClick={() => switchLanguage(next)}
    >
      <span>{label}</span>
    </button>
  );
}
