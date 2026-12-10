import type { ReactNode } from "react";
import { Clock3Icon, MessageSquareWarningIcon } from "lucide-react";
import { ThemeController } from "@/components/theme/ThemeController";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export function AppStatusBar({
  context,
  aiAction,
  navigationToggle,
  dataDelayed = false,
  onOpenFeedback,
}: {
  context?: ReactNode;
  /** The 「AI 分析」entry, shown on analysis pages. */
  aiAction?: ReactNode;
  navigationToggle: ReactNode;
  dataDelayed?: boolean;
  onOpenFeedback?: () => void;
}) {
  return (
    <header className="app-status-bar" aria-label="应用状态栏">
      {navigationToggle}
      {context}
      <div className="app-status-bar__actions" role="group" aria-label="全局操作">
        {aiAction}
        {dataDelayed ? (
          <Badge variant="warning" title="最新接收事件尚未完成查询入库" role="status">
            <Clock3Icon aria-hidden="true" /> 数据延迟
          </Badge>
        ) : null}
        {onOpenFeedback ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="gap-1.5 px-2 text-base-content/75 hover:text-base-content"
            aria-label="提交反馈"
            title="反馈与建议"
            onClick={onOpenFeedback}
          >
            <MessageSquareWarningIcon className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">反馈</span>
          </Button>
        ) : null}
        <ThemeController />
      </div>
    </header>
  );
}
