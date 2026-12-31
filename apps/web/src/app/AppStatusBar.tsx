import { localPlayground } from "@/lib/appBase";
import { locale, tr } from "@/i18n";
import { DevMockToggle } from "@/demo/DevMockToggle";
import type { ReactNode } from "react";
import { Clock3Icon, HomeIcon, MessageSquareWarningIcon } from "lucide-react";
import { ThemeController } from "@/components/theme/ThemeController";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export function AppStatusBar({
  mobile,
  context,
  aiAction,
  navigationToggle,
  dataDelayed = false,
  onOpenFeedback,
}: {
  mobile?: boolean;
  context?: ReactNode;
  /** The 「AI 分析」entry, shown on analysis pages. */
  aiAction?: ReactNode;
  navigationToggle: ReactNode;
  dataDelayed?: boolean;
  onOpenFeedback?: () => void;
}) {
  if (mobile && !context && !dataDelayed) return null;
  const cleanScreenshot =
    import.meta.env.DEV &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("clean") === "1";
  const delayBadge = dataDelayed ? (
    <Badge variant="warning" title={tr("最新接收事件尚未完成查询入库")} role="status">
      <Clock3Icon aria-hidden="true" />
      {tr(" 数据延迟")}
    </Badge>
  ) : null;
  return (
    <header className="app-status-bar @container/app-status" aria-label={tr("应用状态栏")}>
      {!mobile && navigationToggle}
      {context}
      {!mobile && (
        <div className="app-status-bar__actions" role="group" aria-label={tr("全局操作")}>
          {aiAction}
          {delayBadge}
          {onOpenFeedback ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="gap-1.5 px-2 text-base-content/75 hover:text-base-content"
              aria-label={tr("提交反馈")}
              title={tr("反馈与建议")}
              onClick={onOpenFeedback}
            >
              <MessageSquareWarningIcon className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{tr("反馈")}</span>
            </Button>
          ) : null}
          {!cleanScreenshot &&
          import.meta.env.DEV &&
          import.meta.env.VITE_DEMO_MODE !== "true" &&
          !localPlayground ? (
            <DevMockToggle />
          ) : null}
          <ThemeController />
          {!cleanScreenshot && (import.meta.env.VITE_DEMO_MODE === "true" || localPlayground) ? (
            <a href={locale === "zh" ? "/zh/" : "/"} className="btn btn-primary btn-sm gap-1.5">
              <HomeIcon className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{tr("返回官网")}</span>
            </a>
          ) : null}
        </div>
      )}
      {mobile && delayBadge}
    </header>
  );
}
