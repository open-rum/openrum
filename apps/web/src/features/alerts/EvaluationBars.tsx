import { tr } from "@/i18n/alerts";
import { cn } from "@/lib/utils";

const barTone: Record<string, string> = {
  breached: "h-4 bg-error",
  suppressed: "h-4 bg-error",
  failed: "h-4 bg-warning",
};

/** One bar per evaluation, oldest first: tall and coloured when it breached or failed. */
export function EvaluationBars({ statuses }: { statuses: string[] }) {
  if (!statuses.length)
    return <p className="mt-2 text-xs text-base-content/70">{tr("等待首次评估")}</p>;
  const breached = statuses.filter((item) => item === "breached" || item === "suppressed").length;
  const failed = statuses.filter((item) => item === "failed").length;
  return (
    <div
      role="img"
      aria-label={tr(
        "最近 {0} 次评估：{1} 次命中阈值，{2} 次评估失败",
        statuses.length,
        breached,
        failed,
      )}
      className="mt-2 flex h-4 items-end gap-0.5"
    >
      {statuses.map((status, index) => (
        <span
          key={index}
          className={cn("w-1.5 rounded-[1px]", barTone[status] ?? "h-1.5 bg-base-content/50")}
        />
      ))}
    </div>
  );
}
