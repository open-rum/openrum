import { ReportQueryError } from "./ReportQueryError";
import { useLibrary } from "./useLibrary";

import { X } from "lucide-react";
import { analysisLink } from "./links";
import { useAnalysisContext } from "@/features/filters/AnalysisContextBar";
import { type Saved } from "./storage";
import { exceedsReportWindow, useReport } from "./data";
import { format, label, zh } from "./reportLabels";

export default function PinnedReports({ project, user }: { project: string; user: string }) {
  const { metadata, items: all, write } = useLibrary(project, user);
  const items = all.filter((i) => i.pinned);
  if (!items.length) return null;
  return (
    <section
      className={
        "grid gap-3 mb-4 " +
        (items.length === 1
          ? ""
          : items.length === 2
            ? "lg:grid-cols-2"
            : "lg:grid-cols-2 xl:grid-cols-3")
      }
    >
      {items.map((s) => (
        <Card
          key={s.id}
          project={project}
          saved={s}
          displayName={metadata.get(s.report.kind, s.report.event).displayName}
          remove={() => void write({ action: "preferences", id: s.id, pinned: false })}
        />
      ))}
    </section>
  );
}
function Card({
  project,
  saved,
  remove,
  displayName,
}: {
  displayName: string;
  project: string;
  saved: Saved;
  remove: () => void;
}) {
  const { report: r, id } = saved;
  const ctx = useAnalysisContext();
  const scoped = {
    ...r,
    days: ctx ? (+ctx.to - Number(ctx.from)) / 86400000 : r.days,
    environment: ctx?.environment,
  };
  const { data, error } = useReport(project, ctx ? +ctx.to : 0, scoped);
  const title = (id: string) => r.fields.find((f) => f.id === id)?.alias?.trim() || label(id);
  const leaders =
    error || exceedsReportWindow(scoped)
      ? undefined
      : data?.ranking
          .filter((row) => row[r.metric] != null)
          .sort((a, b) => Number(b[r.metric]) - Number(a[r.metric]))
          .slice(0, 3);
  return (
    <article className="card card-border bg-base-100 relative min-w-0">
      <button
        className="absolute top-3 right-3 btn btn-circle btn-xs btn-ghost"
        onClick={remove}
        aria-label={zh ? "从仪表盘移除" : "Unpin"}
      >
        <X size={15} />
      </button>
      <a
        className={
          "p-4 hover:bg-base-200/30 rounded-box grid gap-4 items-center " +
          (leaders?.length ? "sm:grid-cols-2" : "")
        }
        href={analysisLink(project, r.kind, r.event, id, "reports")}
      >
        <div className="min-w-0">
          <h3 className="font-semibold truncate mr-6">{r.name}</h3>
          <div className="text-xs text-base-content/70 mt-1 truncate">
            {displayName} · {title(r.metric)}
            {Object.values(r.filters)
              .filter(Boolean)
              .map((v) => " · " + v)
              .join("")}
          </div>
          <div className="text-2xl font-semibold tabular-nums my-2">
            {exceedsReportWindow(scoped) ? (
              <span className="text-sm">
                {zh ? "请选择 7 天以内的时间范围" : "Select a range of up to 7 days"}
              </span>
            ) : error ? (
              <ReportQueryError error={error} />
            ) : !data ? (
              "…"
            ) : (
              format(r.metric, data.total[r.metric])
            )}
          </div>
        </div>
        <div className="min-w-0">
          {leaders?.length ? (
            <div className="text-xs text-base-content/70">{title(r.rank)}</div>
          ) : null}
          {leaders?.map((row) => (
            <div className="flex gap-2 justify-between text-sm mt-1 tabular-nums" key={row[r.rank]}>
              <span className="truncate">{format(r.rank, row[r.rank])}</span>
              {format(r.metric, row[r.metric])}
            </div>
          ))}
        </div>
      </a>
    </article>
  );
}
