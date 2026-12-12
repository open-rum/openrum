import { tr } from "@/i18n/settings";
import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { canManageProjects, updateProject, type Project } from "@/lib/api/projects";
import { DEFAULT_RESOURCE_SAMPLE_RATE, RESOURCE_SAMPLE_RATE_WARNING } from "@/lib/api/resources";
import type { UsageResponse } from "@/lib/api/usage";
import { ImpactPreview } from "./ImpactPreview";
import { calculateSamplingImpact } from "./impact";

export function SamplingForm({
  project,
  usage,
  previewFallback,
}: {
  project: Project;
  usage?: UsageResponse;
  previewFallback?: ReactNode;
}) {
  const queryClient = useQueryClient();
  const [savedProject, setSavedProject] = useState(project);
  const [eventRate, setEventRate] = useState(project.eventSampleRate);
  const [apiRate, setAPIRate] = useState(project.apiSampleRate);
  const [errorRate, setErrorRate] = useState(project.errorSampleRate);
  // An older server has no resource rate; the field is then hidden and never sent.
  const resourceSupported = project.resourceSampleRate !== undefined;
  const [resourceRate, setResourceRate] = useState(
    project.resourceSampleRate ?? DEFAULT_RESOURCE_SAMPLE_RATE,
  );
  const canManage = canManageProjects(project.role);
  const mutation = useMutation({
    mutationFn: () =>
      updateProject(project.id, {
        eventSampleRate: eventRate,
        apiSampleRate: apiRate,
        errorSampleRate: errorRate,
        ...(resourceSupported ? { resourceSampleRate: resourceRate } : {}),
      }),
    onSuccess: (updated) => {
      setSavedProject(updated);
      setEventRate(updated.eventSampleRate);
      setAPIRate(updated.apiSampleRate);
      setErrorRate(updated.errorSampleRate);
      setResourceRate(updated.resourceSampleRate ?? DEFAULT_RESOURCE_SAMPLE_RATE);
      queryClient.setQueryData(["project", project.id], updated);
      queryClient.setQueryData<{ projects: Project[] }>(
        ["projects", project.organizationId],
        (current) =>
          current
            ? {
                ...current,
                projects: current.projects.map((item) => (item.id === updated.id ? updated : item)),
              }
            : current,
      );
    },
    onError: () => {
      setEventRate(savedProject.eventSampleRate);
      setAPIRate(savedProject.apiSampleRate);
      setErrorRate(savedProject.errorSampleRate);
      setResourceRate(savedProject.resourceSampleRate ?? DEFAULT_RESOURCE_SAMPLE_RATE);
    },
  });
  // The SDK keeps successful loads at the resource rate capped by the event rate; the warning
  // and the projection both read this effective rate.
  const effectiveResourceRate = Math.min(resourceRate, eventRate);
  const impact = usage
    ? calculateSamplingImpact(usage, eventRate, apiRate, errorRate, resourceRate)
    : undefined;
  const changed =
    eventRate !== savedProject.eventSampleRate ||
    apiRate !== savedProject.apiSampleRate ||
    errorRate !== savedProject.errorSampleRate ||
    (resourceSupported && resourceRate !== savedProject.resourceSampleRate);
  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <form
        className="card card-border bg-base-100 p-6"
        onSubmit={(event) => {
          event.preventDefault();
          mutation.mutate();
        }}
      >
        <h3 className="card-title text-base">{tr("事件保留比例")}</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {tr(
            "100% 表示全部保留，0% 表示不上报该类事件。配置将在 5 分钟内分发到启用远程配置的在线 SDK。",
          )}
        </p>
        <RateField
          label={tr("页面、性能与自定义事件")}
          value={eventRate}
          onChange={setEventRate}
          disabled={!canManage || mutation.isPending}
        />
        <RateField
          label={tr("API 请求事件")}
          value={apiRate}
          onChange={setAPIRate}
          disabled={!canManage || mutation.isPending}
        />
        <RateField
          label={tr("错误事件")}
          value={errorRate}
          onChange={setErrorRate}
          disabled={!canManage || mutation.isPending}
        />
        {resourceSupported ? (
          <>
            <RateField
              label={tr("静态资源加载（成功）")}
              value={resourceRate}
              step={5}
              onChange={setResourceRate}
              disabled={!canManage || mutation.isPending}
            />
            <p className="mt-2 text-xs leading-5 text-base-content/70">
              {tr(
                "JS、CSS、图片与字体的加载事件数量较大，一次页面访问即可产生数十条。默认 10% 足以反映加载耗时与趋势；加载失败的资源按错误事件采样率上报（默认 100%），不受此比例影响。",
              )}
            </p>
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
        ) : null}
        <div className="mt-5 flex flex-row-reverse flex-wrap justify-start items-center gap-3 border-t border-base-300 pt-5">
          <Button type="submit" disabled={!canManage || mutation.isPending || !changed}>
            {mutation.isPending ? tr("保存中…") : tr("保存采样配置")}
          </Button>
          {!canManage ? (
            <span className="text-sm text-muted-foreground">{tr("Member / Viewer 仅可查看")}</span>
          ) : null}
          {mutation.isSuccess && !changed ? (
            <span className="text-sm text-(--ds-success)" role="status">
              {tr("已保存并开始分发")}
            </span>
          ) : null}
        </div>
        {mutation.error ? (
          <p className="mt-3 text-sm text-destructive" role="alert">
            {tr("保存失败，已回滚到服务端配置。")}
          </p>
        ) : null}
      </form>
      <div className="space-y-4">
        {impact ? (
          <ImpactPreview impact={impact} />
        ) : (
          <section
            className="card card-border bg-base-100 p-5 text-sm leading-6 text-base-content/70"
            aria-label={tr("用量预估")}
          >
            <h3 className="card-title mb-2 text-base">{tr("用量预估")}</h3>
            {previewFallback}
          </section>
        )}
        <p className="text-xs leading-5 text-base-content/70">
          {tr(
            "预估基于最近 7 天、全部环境和事件类型。建议保留 100% 错误事件，优先调整高频行为和 API 事件。服务器过载时的处理方式请在「速率限制」中设置。",
          )}
        </p>
      </div>
    </div>
  );
}

function RateField({
  label,
  value,
  step = 10,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  /** Percentage points per slider step. */
  step?: number;
  onChange: (value: number) => void;
  disabled: boolean;
}) {
  const percentage = Math.round(value * 100);
  return (
    <div className="mt-6 text-sm font-medium">
      <span className="flex items-center justify-between">
        <span>{label}</span>
        <strong>{percentage}%</strong>
      </span>
      <input
        type="range"
        className="range range-primary range-xs mt-3 w-full"
        min={0}
        max={100}
        step={step}
        value={percentage}
        disabled={disabled}
        aria-label={tr("{0}采样率", label)}
        aria-valuetext={`${percentage}%`}
        onChange={(event) => onChange(Number(event.target.value) / 100)}
      />
    </div>
  );
}
