import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { locale, tr } from "@/i18n";
import { localPlayground } from "@/lib/appBase";
import { docsUrl } from "@/lib/docs";
import { useState } from "react";
import { InfoIcon, XIcon } from "lucide-react";

const hiddenKey = "openrum.demoBannerHidden";

export function DemoBanner({ compact = false }: { compact?: boolean }) {
  const [hidden, setHidden] = useState(() => {
    try {
      return sessionStorage.getItem(hiddenKey) === "true";
    } catch {
      return false;
    }
  });
  if (compact)
    return (
      <Popover>
        <PopoverTrigger className="mobile-demo" aria-label={tr("演示环境")}>
          Demo
        </PopoverTrigger>
        <PopoverContent align="end" className="w-60 text-sm">
          <strong>{tr("演示环境")}</strong>
          <p className="my-2">{tr("刷新后会重置你的修改。")}</p>
          <div className="flex flex-wrap items-center gap-3">
            <a className="link" href={docsUrl()} target="_blank" rel="noreferrer">
              {tr("自托管指南")}
            </a>
            {import.meta.env.VITE_DEMO_MODE === "true" || localPlayground ? (
              <a className="link" href={locale === "zh" ? "/zh/" : "/"}>
                {tr("返回官网")}
              </a>
            ) : null}
          </div>
        </PopoverContent>
      </Popover>
    );
  if (hidden) return null;
  return (
    <div
      role="note"
      className="alert alert-info alert-soft flex items-center justify-center gap-2 rounded-none px-3 py-2 text-xs"
    >
      <InfoIcon aria-hidden="true" className="size-4 shrink-0" />
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-start leading-5">
        <strong className="font-semibold">{tr("演示环境")}</strong>
        <span>{tr("刷新后会重置你的修改。")}</span>
        <a
          className="link whitespace-nowrap underline-offset-2"
          href={docsUrl()}
          target="_blank"
          rel="noreferrer"
        >
          {tr("自托管指南")}
        </a>
      </div>
      <button
        type="button"
        className="btn btn-ghost btn-xs btn-square shrink-0"
        aria-label={tr("隐藏说明")}
        title={tr("隐藏说明")}
        onClick={() => {
          setHidden(true);
          try {
            sessionStorage.setItem(hiddenKey, "true");
          } catch {
            // Dismiss for this mount even when storage is unavailable.
          }
        }}
      >
        <XIcon className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
