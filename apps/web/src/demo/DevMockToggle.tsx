import { tr } from "@/i18n";
import { toast } from "sonner";
import { devMockMode, switchDevMockMode } from "./mode";

export function DevMockToggle() {
  return (
    <label className="btn btn-ghost btn-sm" title={tr("切换模拟数据并重新加载控制台")}>
      {tr("模拟数据")}
      <input
        type="checkbox"
        role="switch"
        className="toggle toggle-xs toggle-primary"
        checked={devMockMode}
        onChange={() => {
          try {
            switchDevMockMode();
          } catch {
            toast.error(tr("无法保存模拟数据设置，请允许浏览器使用本地存储"));
          }
        }}
      />
    </label>
  );
}
