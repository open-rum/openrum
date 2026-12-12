import { tr } from "@/i18n/settings";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { RESOURCE_SAMPLE_RATE_WARNING } from "@/lib/api/resources";

export function ResourceSamplingNotice({
  resourceRate,
  eventRate,
}: {
  resourceRate: number;
  eventRate: number;
}) {
  // Successful loads only come from sampled sessions.
  const effectiveResourceRate = Math.min(resourceRate, eventRate);
  return (
    <>
      {resourceRate > eventRate ? (
        <p className="mt-2 text-xs leading-5 text-base-content/70" data-resource-capped="">
          {tr("页面、性能与自定义事件的保留比例为 ")}
          {Math.round(eventRate * 100)}
          {tr("%，静态资源实际按")} {Math.round(effectiveResourceRate * 100)}
          {tr("% 采样：被采样的会话才会上报成功加载的资源。")}
        </p>
      ) : null}
      {effectiveResourceRate > RESOURCE_SAMPLE_RATE_WARNING ? (
        <Alert variant="warning" className="mt-3">
          <AlertDescription>
            {tr("静态资源实际采样率高于 ")}
            {Math.round(RESOURCE_SAMPLE_RATE_WARNING * 100)}
            {tr(
              "% 时，接收的事件量与 ClickHouse 存储用量将显著增加。请确认用量与存储容量后再保存。",
            )}
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}
