import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { locale, tr } from "@/i18n";
import { localPlayground } from "@/lib/appBase";
import { docsUrl } from "@/lib/docs";
import { useEffect } from "react";
import { toast } from "sonner";

// Respect tabs that dismissed the old banner, including after a reload.
const hiddenKey = "openrum.demoBannerHidden";
let shownInDocument = false;

export function DemoNotice({ mobile }: { mobile: boolean }) {
  useEffect(() => {
    if (shownInDocument) return;
    // Wait for the sibling Toaster to subscribe. StrictMode cancels the first mount.
    const timer = window.setTimeout(() => {
      if (shownInDocument) return;
      shownInDocument = true;
      try {
        if (sessionStorage.getItem(hiddenKey) === "true") return;
        sessionStorage.setItem(hiddenKey, "true");
      } catch {
        // The document guard still prevents repeats when storage is blocked.
      }

      toast.info(tr("演示环境"), {
        id: "demo-notice",
        duration: 5000,
        position: "top-center",
        unstyled: true,
        classNames: {
          toast:
            "alert alert-info alert-soft flex w-full items-center gap-2 py-2 pr-2 pl-3 text-xs",
          content: "flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5",
          title: "font-semibold",
          closeButton: "btn btn-ghost btn-xs btn-square order-last text-current",
        },
        closeButton: true,
        description: (
          <>
            {tr("刷新后会重置你的修改。")}{" "}
            <a
              className="link whitespace-nowrap underline-offset-2"
              href={docsUrl()}
              target="_blank"
              rel="noreferrer"
            >
              {tr("自托管指南")}
            </a>
          </>
        ),
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  if (!mobile) return null;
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
}
