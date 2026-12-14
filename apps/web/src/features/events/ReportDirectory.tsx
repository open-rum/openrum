import { useState } from "react";
import { Star, Trash2, ChartColumn, ChevronDown, Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import type { ReportLibrary } from "@/features/analytics/reports/useLibrary";
import { label, zh, demo } from "@/features/analytics/reports/reportLabels";
import { analysisLink, forEvent, type DirectoryView } from "@/features/analytics/reports/links";
import type { Saved } from "@/features/analytics/reports/storage";
import type { EventMetadata } from "./eventMetadata";
import { isMetric, type Report } from "@/features/analytics/reports/eventReport";
import { exceedsReportWindow } from "@/features/analytics/reports/data";

export type Directory = {
  project: string;
  items: Saved[];
  view: DirectoryView;
  setReportsOnly: (checked: boolean) => void;
  metadata: EventMetadata;
  days: number;
};

function ReportWindowHint({ report, days }: { report: Report; days: number }) {
  if (!exceedsReportWindow(report, days)) return null;
  return (
    <span className="badge badge-sm badge-soft badge-info shrink-0 whitespace-nowrap">
      {zh ? "最多 7 天" : "7-day limit"}
    </span>
  );
}

export function ReportMenu({
  directory,
  kind,
  name,
}: {
  directory: Directory;
  kind: string;
  name: string;
}) {
  const items = forEvent(directory.items, kind, name);
  if (kind !== "custom" && !items.length) return null;
  const href = (id?: string) => analysisLink(directory.project, kind, name, id, directory.view);
  return (
    <div
      className="flex items-center justify-end gap-1 sm:gap-3"
      onClick={(e) => e.stopPropagation()}
    >
      {items.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="btn btn-sm btn-ghost font-normal max-sm:px-1">
              {items.length}
              <span className="max-sm:sr-only">{zh ? " 个报表" : " reports"}</span>
              <ChevronDown size={13} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56 max-w-[85vw]">
            {items.map((s) => (
              <DropdownMenuItem key={s.id} asChild>
                <a href={href(s.id)}>
                  {s.favorite && <Star size={14} fill="currentColor" />}
                  <span className="truncate">{s.report.name}</span>
                  <ReportWindowHint report={s.report} days={directory.days} />
                  {s.shared && <span className="badge badge-xs">{zh ? "项目" : "Project"}</span>}
                </a>
              </DropdownMenuItem>
            ))}
            {kind === "custom" && (
              <DropdownMenuItem asChild>
                <a href={href() + "&new=1"}>
                  <Plus size={14} />
                  {zh ? "新建报表" : "New report"}
                </a>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {kind === "custom" && (
        <a className="btn btn-sm btn-ghost text-primary max-sm:px-1" href={href()}>
          <ChartColumn size={15} className="max-sm:hidden" />
          {zh ? "分析" : "Analyze"}
        </a>
      )}
    </div>
  );
}
export function MyReports({
  directory,
  library,
  onBrowse,
}: {
  directory: Directory;
  library: ReportLibrary;
  onBrowse: () => void;
}) {
  const [query, setQuery] = useState("");
  const [remove, setRemove] = useState<Saved>();
  const [scope, setScope] = useState("all");
  const items = directory.items
    .filter((s) => scope === "all" || !!s.shared === (scope === "project"))
    .filter(({ report: r }) =>
      (r.name + " " + directory.metadata.get(r.kind, r.event).search)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => Number(b.favorite) - Number(a.favorite));
  if (!library.ready) return library.error ? null : <div className="skeleton h-48" />;
  return (
    <section className="card card-border bg-base-100 min-w-0">
      <div className="p-4 flex items-center justify-between flex-wrap gap-3">
        <Input
          type="search"
          className="input-sm max-w-xs"
          placeholder={zh ? "搜索报表或事件" : "Search reports or events"}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {demo ? (
          <span className="text-xs text-base-content/65">
            {zh ? "保存在当前浏览器" : "Saved in this browser"}
          </span>
        ) : (
          <div className="tabs tabs-box tabs-sm">
            {[
              ["all", zh ? "全部" : "All"],
              ["personal", zh ? "个人报表" : "Personal"],
              ["project", zh ? "项目报表" : "Project"],
            ].map(([key, text]) => (
              <button
                key={key}
                className={"tab " + (scope === key ? "tab-active" : "")}
                onClick={() => setScope(key)}
              >
                {text}
              </button>
            ))}
          </div>
        )}
      </div>
      {!!library.legacy.length && (
        <div className="px-4 pb-3 flex flex-wrap gap-3 text-sm items-center">
          <span>
            {zh ? "此浏览器中的旧报表" : "Reports in this browser"} · {library.legacy.length}
          </span>
          <button
            className="btn btn-sm"
            disabled={library.busy}
            onClick={() => void library.importLegacy()}
          >
            {zh ? "导入个人报表" : "Import as personal"}
          </button>
        </div>
      )}
      {items.map((s) => {
        const r = s.report;
        const groups = r.fields
          .filter((f) => !isMetric(f.id))
          .map((f) => f.alias?.trim() || label(f.id));
        return (
          <div
            className="flex items-center gap-2 p-3 border-t border-base-200 hover:bg-base-200/30"
            key={s.id}
          >
            <button
              className="btn btn-ghost btn-circle btn-sm"
              title={s.favorite ? (zh ? "取消收藏" : "Unfavorite") : zh ? "收藏" : "Favorite"}
              aria-pressed={s.favorite}
              disabled={library.busy}
              onClick={() =>
                void library.write({ action: "preferences", id: s.id, favorite: !s.favorite })
              }
            >
              <Star
                size={16}
                className={s.favorite ? "text-warning" : "text-base-content/50"}
                fill={s.favorite ? "currentColor" : "none"}
              />
            </button>
            <a
              className="flex-1 grid sm:grid-cols-[2fr_1fr_2fr] min-w-0 sm:gap-4 items-center text-sm"
              href={analysisLink(directory.project, r.kind, r.event, s.id, "reports")}
            >
              <span className="flex min-w-0 items-center gap-2 max-sm:flex-wrap">
                <span className="font-medium truncate hover:underline">{r.name}</span>
                <ReportWindowHint report={r} days={directory.days} />
              </span>
              <span className="truncate text-base-content/70">
                {directory.metadata.get(r.kind, r.event).displayName}
              </span>
              <span className="hidden sm:block truncate text-base-content/70">
                {groups.join(" · ") || label(r.metric)}
              </span>
            </a>
            {!demo && (
              <span className="badge badge-sm badge-ghost">
                {s.shared ? (zh ? "项目" : "Project") : zh ? "个人" : "Personal"}
              </span>
            )}
            {s.pinned && (
              <span className="badge badge-sm badge-ghost">{zh ? "仪表盘" : "Dashboard"}</span>
            )}
            {s.editable !== false && (
              <button
                className="btn btn-ghost btn-sm btn-circle"
                title={zh ? "删除报表" : "Delete report"}
                onClick={() => setRemove(s)}
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
        );
      })}
      {!items.length && (
        <div className="text-center py-12 text-sm text-base-content/70">
          {query ? (
            zh ? (
              "没有匹配的报表"
            ) : (
              "No matching reports"
            )
          ) : (
            <>
              <p>
                {zh
                  ? "选择自定义事件，配置字段后保存第一张报表。"
                  : "Choose a custom event and save your first report."}
              </p>
              <button className="btn btn-sm mt-4" onClick={onBrowse}>
                {zh ? "查看全部事件" : "Browse events"}
              </button>
            </>
          )}
        </div>
      )}
      <Dialog
        open={!!remove}
        onOpenChange={(open) => {
          if (!open) setRemove(undefined);
        }}
      >
        <DialogContent>
          <DialogTitle>{zh ? "删除报表" : "Delete report"}</DialogTitle>
          <DialogDescription>
            {remove?.report.name}
            {remove?.shared &&
              (zh ? " · 所有项目成员将无法访问" : " · Removes it for all project members")}
            {remove?.pinned &&
              (zh ? " · 将同时从仪表盘移除" : " · Also removes the dashboard card")}
          </DialogDescription>
          <DialogFooter>
            <button className="btn" onClick={() => setRemove(undefined)}>
              {zh ? "取消" : "Cancel"}
            </button>
            <button
              className="btn btn-error"
              disabled={library.busy}
              onClick={async () => {
                if (
                  remove &&
                  (await library.write({
                    action: "delete",
                    id: remove.id,
                    revision: remove.revision,
                  }))
                )
                  setRemove(undefined);
              }}
            >
              {zh ? "删除" : "Delete"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
