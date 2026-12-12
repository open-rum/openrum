import { tr, formatLocale } from "@/i18n";
import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { SparklesIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAnalysisContext } from "@/features/filters/AnalysisContextBar";
import { analysisRangePresets } from "@/lib/filters/timeRange";

// The panel and its prompt templates load on first open, outside the initial bundle.
const AIAnalysisPanel = lazy(() =>
  import("./AIAnalysisPanel").then((module) => ({ default: module.AIAnalysisPanel })),
);

/**
 * 「AI 分析」in the status bar of analysis pages: suggests connecting OpenRUM MCP and offers
 * questions about what the page shows.
 */
export function AIAnalysisButton({
  projectId,
  projectName,
  pathname,
}: {
  projectId: string;
  projectName: string;
  pathname: string;
}) {
  const [open, setOpen] = useState(false);
  const context = useAnalysisContext();
  const search = useSyncExternalStore(
    subscribeLocation,
    () => window.location.search,
    () => "",
  );
  const preset = analysisRangePresets.find((item) => item.value === context?.timePreset);
  const range =
    preset?.label ??
    (context
      ? tr("{0} 至 {1}", formatDay(context.from), formatDay(context.to))
      : tr("最近 24 小时"));
  const resourceUrl = pathname.endsWith("/resources")
    ? (new URLSearchParams(search).get("url") ?? undefined)
    : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="ai-trigger"
          aria-label={tr("AI 分析（MCP）")}
          title={tr("AI 分析：接入 MCP，用 AI 助手查询监控数据")}
        >
          <SparklesIcon aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="ai-popover w-[min(26rem,calc(100vw-2rem))] p-0">
        {open ? (
          <Suspense
            fallback={<div className="p-4 text-sm text-base-content/70">{tr("正在加载…")}</div>}
          >
            <AIAnalysisPanel
              projectId={projectId}
              pathname={pathname}
              projectName={projectName}
              range={range}
              environment={context?.environment}
              resourceUrl={resourceUrl}
            />
          </Suspense>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function formatDay(date: Date) {
  return date.toLocaleString(formatLocale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function subscribeLocation(callback: () => void) {
  window.addEventListener("popstate", callback);
  window.addEventListener("openrum:urlchange", callback);
  return () => {
    window.removeEventListener("popstate", callback);
    window.removeEventListener("openrum:urlchange", callback);
  };
}
