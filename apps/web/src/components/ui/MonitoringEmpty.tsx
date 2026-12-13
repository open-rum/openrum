import type { EmptyReason } from "@/components/illustrations/MonitoringIllustration";
import type { LucideIcon } from "lucide-react";
import { tr } from "@/i18n";
import { useAnalysisContext } from "@/features/filters/AnalysisContextBar";
import { findTimePreset } from "@/lib/filters/timeRange";
import { Button } from "./button";
import { EmptyState } from "./EmptyState";

export function ExpandRange() {
  const range = useAnalysisContext();
  if (!range) return null;
  const duration = range.to.getTime() - range.from.getTime();
  const next = ["24h", "7d", "30d"]
    .map(findTimePreset)
    .find((item) => item && "duration" in item && item.duration > duration);
  if (!next || !("duration" in next)) return null;
  const { duration: span, value } = next;
  const preset = findTimePreset(range.timePreset);
  const rolling = preset && "duration" in preset;
  const expand = () =>
    range.update(
      rolling ? { timePreset: value } : { from: new Date(range.to.getTime() - span), to: range.to },
    );
  return (
    <Button size="sm" variant="outline" onClick={expand}>
      {rolling ? next.label : tr("扩大时间范围")}
    </Button>
  );
}

export function MonitoringEmpty({
  icon,
  illustration,
  title,
  onClear,
  clearLabel,
  projectId,
  setupLabel,
  description,
}: {
  icon: LucideIcon;
  illustration?: EmptyReason;
  title?: string;
  onClear?: () => void;
  clearLabel?: string;
  projectId?: string;
  setupLabel?: string;
  description?: string;
}) {
  return (
    <section className="card card-border bg-base-100">
      <EmptyState
        icon={icon}
        illustration={illustration ?? (onClear ? "search" : "time")}
        title={title ?? tr("没有匹配结果")}
        description={
          description ??
          (onClear ? tr("试试其他关键词或筛选条件。") : tr("试试其他时间范围或环境。"))
        }
        action={
          onClear ? (
            <Button size="sm" variant="outline" onClick={onClear}>
              {clearLabel ?? tr("清除筛选条件")}
            </Button>
          ) : (
            <div className="flex flex-wrap justify-center gap-2">
              <ExpandRange />
              {projectId && setupLabel ? (
                <Button asChild size="sm" variant="ghost">
                  <a href={`/projects/${encodeURIComponent(projectId)}/onboarding`}>{setupLabel}</a>
                </Button>
              ) : null}
            </div>
          )
        }
      />
    </section>
  );
}
