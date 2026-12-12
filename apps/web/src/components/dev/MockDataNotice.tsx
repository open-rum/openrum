import { tr } from "@/i18n";
import { EyeOffIcon, FlaskConicalIcon } from "lucide-react";
import { useId } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Switch } from "@/components/ui/switch";
import { MOCK_DATA_AVAILABLE } from "./mockData";

/**
 * The preview-data switch under a page title. It renders nothing outside development builds,
 * and stays on screen while preview data shows, so it is never mistaken for project data.
 * Callers may also pass `hidden`/`onHide` to temporarily hide the banner for clean screenshots
 * (press Alt+Shift+M or reload to bring it back).
 */
export function MockDataNotice({
  enabled,
  onChange,
  hidden = false,
  onHide,
}: {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
  hidden?: boolean;
  onHide?: () => void;
}) {
  const id = useId();
  if (!MOCK_DATA_AVAILABLE || hidden) return null;
  return (
    <Alert
      role="status"
      variant={enabled ? "warning" : "info"}
      className="items-center has-[>svg]:grid-cols-[auto_1fr_auto]"
    >
      <FlaskConicalIcon aria-hidden="true" />
      <AlertTitle>{enabled ? tr("当前显示模拟数据") : tr("开发环境")}</AlertTitle>
      <AlertDescription className="col-start-2">
        {enabled
          ? tr("页面数据由浏览器生成，仅用于预览页面效果，不代表项目真实数据。")
          : tr("可启用模拟数据以预览页面效果。模拟数据不会写入项目。")}
      </AlertDescription>
      <div className="col-start-3 row-span-2 row-start-1 flex items-center gap-3">
        {enabled && onHide ? (
          <button
            type="button"
            className="btn btn-ghost btn-xs gap-1"
            title={tr("隐藏模拟数据提示条以便截图（按 Alt+Shift+M 或刷新页面可恢复）")}
            onClick={onHide}
          >
            <EyeOffIcon className="size-3.5" aria-hidden="true" />
            {tr("隐藏提示条")}
          </button>
        ) : null}
        <label htmlFor={id} className="flex cursor-pointer items-center gap-2 text-sm">
          {tr("使用模拟数据")}
          <Switch id={id} size="sm" checked={enabled} onCheckedChange={onChange} />
        </label>
      </div>
    </Alert>
  );
}
