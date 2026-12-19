import { ReportQueryError } from "./reports/ReportQueryError";
import { useLibrary, type ReportLibrary } from "./reports/useLibrary";
import { EventPicker } from "./reports/EventPicker";
import { EventInfoEditor, EventType } from "@/features/events/EventInfoEditor";
import { useEffect, useMemo, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { analysisSession } from "./reports/analysisSession";
import { ReportSamples } from "./reports/ReportSamples";
import { useParams } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  Ban,
  Columns3,
  Copy,
  Download,
  Ellipsis,
  Filter,
  GitCompareArrows,
  Minus,
  Plus,
  Save,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ConsolePage, ConsolePageHeader } from "@/components/layout/ConsolePage";
import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { ReportChart } from "./reports/ReportChart";
import { directoryLink, forEvent } from "./reports/links";
import { isMetric, additive, type Report, type Row } from "./reports/eventReport";
import { label, display, format, zh, demo } from "./reports/reportLabels";
import { ReportFields } from "./reports/ReportFields";
import {
  choices,
  exceedsReportWindow,
  sampleRequest,
  useOptions,
  useReport,
  useReportComparison,
  type Choice,
} from "./reports/data";
import { periodChange } from "@/lib/charts/comparison";

import { useQuery } from "@tanstack/react-query";
import { sessionQueryOptions } from "@/lib/auth/session";
import { useAnalysisContext } from "@/features/filters/AnalysisContextBar";
import { useMinuteClock } from "@/lib/filters/useMinuteClock";
import { LayoutDashboard } from "lucide-react";
import { appBase } from "@/lib/appBase";
function csvCell(text: string) {
  const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function AnalysisPage() {
  const { projectId } = useParams({ strict: false });
  const session = useQuery(sessionQueryOptions());
  const library = useLibrary(projectId ?? "", session.data?.userId);
  const [switchKey, setSwitchKey] = useState(0);
  const end = useMinuteClock(5) * 60000;
  const params = new URLSearchParams(location.search);
  const kind = params.get("eventKind"),
    event = params.get("eventName");
  const catalog = useQuery({
    queryKey: ["report-catalog", projectId, kind, event, end],
    queryFn: ({ signal }) => choices(projectId!, end, signal, kind, event),
    enabled: !!projectId,
    staleTime: 300000,
    retry: false,
    placeholderData: (prev, query) =>
      query?.queryKey[1] === projectId &&
      query?.queryKey[2] === kind &&
      query?.queryKey[3] === event
        ? prev
        : undefined,
  });
  if (!projectId) return null;
  const options = catalog.data;
  if (!session.data || !options?.length || !library.ready)
    return (
      <ConsolePage width="fluid">
        <ConsolePageHeader
          title={zh ? "事件分析" : "Event analysis"}
          breadcrumbs={[
            { label: zh ? "事件" : "Events", href: directoryLink(projectId) },
            { label: zh ? "分析" : "Analysis" },
          ]}
        />
        {catalog.error ? (
          <ReportQueryError
            error={catalog.error}
            scope="catalog"
            retry={() => void catalog.refetch()}
          />
        ) : session.error || library.error ? (
          <button
            className="btn"
            onClick={() => {
              void session.refetch();
              void catalog.refetch();
              if (library.error) void library.retry();
            }}
          >
            {zh ? "加载失败，重试" : "Retry"}
          </button>
        ) : catalog.isPending || session.isPending || !library.ready ? (
          <div className="skeleton h-56" />
        ) : (
          <div className="card card-border items-center py-16">
            {zh ? "近 30 天没有事件数据" : "No events in the last 30 days"}
          </div>
        )}
      </ConsolePage>
    );

  return (
    <Analysis
      key={library.key + ":" + switchKey}
      library={library}
      switched={() => setSwitchKey((v) => v + 1)}
      projectId={projectId}
      options={options}
      end={end}
    />
  );
}

function Analysis({
  projectId,
  switched,
  library,
  options,
  end,
}: {
  projectId: string;
  switched: () => void;
  library: ReportLibrary;
  options: Choice[];
  end: number;
}) {
  const context = useAnalysisContext();
  const reportEnd = context ? +context.to : end;
  const { items: saved, metadata } = library;
  const params = new URLSearchParams(location.search);
  const initial = saved.find((s) => s.id === params.get("report"));
  const requested = params.get("eventName") ?? initial?.report.event;
  const kind = params.get("eventKind") ?? initial?.report.kind;
  const choice =
    options.find((o) => o.name === requested && (!kind || o.kind === kind)) ?? options[0];

  const info = metadata.get(choice.kind, choice.name);
  const related = forEvent(saved, choice.kind, choice.name);
  const session = useMemo(
    () => analysisSession(library.key, choice.kind, choice.name),
    [library.key, choice.kind, choice.name],
  );
  const [start] = useState(() => session.start(params, related));
  const [current, setCurrent] = useState(start.base?.id ?? "");
  const selected = related.find((s) => s.id === current);
  const [report, setReport] = useState<Report>(start.report);
  const [base, setBase] = useState(start.base);
  const [draftChanged, setDraftChanged] = useState(start.dirty);
  const [sample, setSample] = useState<ReturnType<typeof sampleRequest>>();
  const [shared, setShared] = useState(false);
  const [editor, setEditor] = useState(false);
  const [setup, setSetup] = useState(start.setup);
  const dirty = setup ? draftChanged : !base || base.report !== report;
  useEffect(() => {
    session.remember(current);
  }, [session, current]);
  useEffect(() => {
    if (!dirty || !session.store(base, report, setup)) return;
    // Consume one-shot instructions so reload restores this tab's edits.
    const url = new URL(window.location.href);
    if (
      url.searchParams.has("new") ||
      url.searchParams.has("detailGroup") ||
      [...url.searchParams.keys()].some((k) => k.startsWith("detailAttr."))
    ) {
      for (const k of [...url.searchParams.keys()])
        if (k === "new" || k === "detailGroup" || k.startsWith("detailAttr."))
          url.searchParams.delete(k);
      window.history.replaceState(window.history.state, "", url);
    }
  }, [session, base, dirty, report, setup]);
  const [dialog, setDialog] = useState<"save" | "copy" | "delete" | null>(null);
  const [name, setName] = useState("");
  const [limit, setLimit] = useState(20);
  const [compare, setCompare] = useState(false);
  const { fields, event, filters, rank, metric, sort, asc } = report;
  const days = context ? (reportEnd - Number(context.from)) / 86400000 : report.days;
  const scoped = { ...report, days, environment: context?.environment };

  const config = useOptions(projectId, reportEnd, scoped);
  const values = config.data?.values ?? new Map<string, Set<string>>();
  const numbers = config.data?.numbers ?? [];
  const attributes = [...new Set(["country", "browser", "device", ...values.keys(), rank])].filter(
    Boolean,
  );
  const tooLong = exceedsReportWindow(scoped);
  const result = useReport(projectId, reportEnd, scoped, !setup);
  const comparison = useReportComparison(
    projectId,
    reportEnd,
    scoped,
    compare && !setup && !tooLong,
  );
  const { total, rows, to } = (result.error || tooLong ? undefined : result.data) ?? {
    total: {} as Row,
    rows: [],
    to: new Date(end),
  };
  const title = (id: string) => fields.find((f) => f.id === id)?.alias?.trim() || label(id);
  const sorted = [...rows].sort((a, b) =>
    a[sort] == null || b[sort] == null
      ? Number(a[sort] == null) - Number(b[sort] == null)
      : (asc ? 1 : -1) *
        (typeof a[sort] === "number"
          ? Number(a[sort]) - Number(b[sort])
          : String(a[sort]).localeCompare(String(b[sort]))),
  );
  const metrics = fields.filter((f) => isMetric(f.id) && f.id !== "share");
  const chartMetrics = metrics.length ? metrics : [{ id: "count" }];
  const excludes = report.excludes ?? {};
  const metricMax = useMemo(() => {
    const map = new Map<string, number>();
    for (const { id } of fields) {
      if (!isMetric(id)) continue;
      if (id === "share") {
        map.set(id, 100);
        continue;
      }
      let peak = 0;
      for (const row of rows) {
        const val = typeof row[id] === "number" ? Number(row[id]) : 0;
        if (val > peak) peak = val;
      }
      map.set(id, peak);
    }
    return map;
  }, [fields, rows]);
  const firstDimensionId = fields.find((f) => !isMetric(f.id))?.id;
  const change = (patch: Partial<Report>) => {
    const next = { ...report, ...patch };
    if (
      Object.values(next.filters).filter(Boolean).length > 12 ||
      Object.keys(next.excludes ?? {}).length > 12
    ) {
      toast.error(zh ? "最多 12 个筛选条件" : "Up to 12 filters");
      return;
    }
    if (patch.fields) {
      const groups = patch.fields.filter((f) => !isMetric(f.id));
      if (!groups.length) {
        setEditor(true);
        return;
      }
      if (setup || !groups.some((f) => f.id === next.rank)) next.rank = groups[0].id;
    }
    const available = next.fields.filter((f) => isMetric(f.id));
    if (
      !available.some((f) => f.id === next.metric) ||
      (next.metric === "share" && available.length > 1)
    )
      next.metric = available.find((f) => f.id !== "share")?.id ?? "count";
    if (!next.fields.some((f) => f.id === next.sort)) next.sort = next.metric;
    if (next.chart === "donut" && !additive(next.metric)) next.chart = "area";
    if (next.chart === "stacked-bar" && !additive(next.metric)) next.chart = "line";
    setDraftChanged(true);
    setReport(next);
    setLimit(20);
  };
  const shorten = (timePreset: "24h" | "1h") =>
    context ? context.update({ timePreset }) : change({ days: timePreset === "24h" ? 1 : 1 / 24 });
  const filter = (key: string, value: string) => change({ filters: { ...filters, [key]: value } });
  const includeOnly = (key: string, value: string) => {
    const nextFilters = { ...filters };
    if (nextFilters[key] === value) delete nextFilters[key];
    else nextFilters[key] = value;
    const nextExcludes = { ...excludes };
    if (nextExcludes[key]?.includes(value)) {
      const remaining = nextExcludes[key].filter((item) => item !== value);
      if (remaining.length) nextExcludes[key] = remaining;
      else delete nextExcludes[key];
    }
    change({ filters: nextFilters, excludes: nextExcludes });
  };
  const toggleExclude = (key: string, value: string) => {
    const nextExcludes = { ...excludes };
    const existing = nextExcludes[key] ?? [];
    if (existing.includes(value)) {
      const remaining = existing.filter((item) => item !== value);
      if (remaining.length) nextExcludes[key] = remaining;
      else delete nextExcludes[key];
    } else {
      nextExcludes[key] = [...existing, value];
    }
    const nextFilters = { ...filters };
    if (nextFilters[key] === value) delete nextFilters[key];
    change({ filters: nextFilters, excludes: nextExcludes });
  };
  function activate(id: string) {
    setCurrent(id);
    const url = new URL(window.location.href);
    for (const key of [...url.searchParams.keys()])
      if (key.startsWith("detailAttr.") || key === "new" || key === "detailGroup")
        url.searchParams.delete(key);
    url.searchParams.set("eventKind", choice.kind);
    url.searchParams.set("eventName", choice.name);
    if (id) url.searchParams.set("report", id);
    else {
      url.searchParams.delete("report");
      url.searchParams.set("new", "1");
    }
    window.history.replaceState(window.history.state, "", url);
  }
  const openReport = (id: string) => {
    activate(id);
    const next = related.find((s) => s.id === id);
    setSetup(false);
    setBase(next);
    setDraftChanged(false);
    setReport(next?.report ?? choice.create());
    setLimit(20);
  };
  async function confirm() {
    if (dialog === "delete") {
      if (
        !base ||
        !(await library.write({ action: "delete", id: base.id, revision: base.revision }))
      )
        return;
      session.clear(base.id);
      openReport("");
    } else {
      const next = { ...report, name: name.trim() };
      const result = await library.write(
        dialog === "save" && base
          ? { action: "update", id: base.id, revision: base.revision, report: next }
          : { action: "create", shared: !demo && shared, report: next },
      );
      const item = result?.items.find((s) => s.id === result.savedId);
      if (!item) return;
      if (dialog === "save") session.clear(current);
      activate(item.id);
      setBase(item);
      setReport(item.report);
      toast.success(
        demo
          ? zh
            ? "已保存到当前浏览器"
            : "Saved in this browser"
          : item.shared
            ? zh
              ? "已保存到项目报表"
              : "Project report saved"
            : zh
              ? "已保存到个人报表"
              : "Personal report saved",
      );
    }
    setDialog(null);
  }
  function download() {
    const content = [
      fields.map((f) => title(f.id)),
      ...sorted.map((r) =>
        fields.map(({ id }) =>
          typeof r[id] === "string"
            ? display(String(r[id]))
            : r[id] == null
              ? ""
              : String(Number(Number(r[id]).toFixed(6))),
        ),
      ),
    ]
      .map((r) => r.map(csvCell).join(","))
      .join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff", content], { type: "text/csv;charset=utf-8" }));
    a.download = event + "-" + to.toISOString().slice(0, 10) + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function switchEvent(next: Pick<Choice, "kind" | "name">) {
    if (library.busy) return;
    if (
      dirty &&
      !session.store(base, report, setup) &&
      !window.confirm(
        zh ? "切换事件将丢弃未保存的更改，继续吗？" : "Discard unsaved changes and switch events?",
      )
    )
      return;
    const url = new URL(window.location.href);
    for (const key of [...url.searchParams.keys()])
      if (
        key.startsWith("detailAttr.") ||
        key === "detailGroup" ||
        key === "new" ||
        key === "report"
      )
        url.searchParams.delete(key);
    url.searchParams.set("eventName", next.name);
    url.searchParams.set("eventKind", next.kind);
    window.history.replaceState(window.history.state, "", url);
    switched();
  }
  const nameText = report.name || info.displayName + (zh ? "分析" : " analysis");
  const selectClass = "select-sm w-auto max-w-full";
  return (
    <ConsolePage width="fluid" className={setup ? "report-setup-page" : undefined}>
      <ConsolePageHeader
        documentTitle={info.displayName}
        title={
          <EventPicker
            project={projectId}
            end={end}
            current={choice}
            library={library}
            onChange={switchEvent}
          />
        }
        titleAside={
          <div className="flex items-center gap-2">
            <EventType name={event} kind={report.kind} />
            <EventInfoEditor name={event} kind={report.kind} metadata={metadata} />
          </div>
        }
        description={info.description || undefined}
        breadcrumbs={[
          { label: zh ? "事件" : "Events", href: directoryLink(projectId) },
          { label: info.displayName === event ? (zh ? "事件分析" : "Event analysis") : event },
        ]}
      />
      {(!setup || related.length > 0) && (
        <div className="flex items-center flex-wrap gap-2">
          {related.length ? (
            <NativeSelect
              aria-label={zh ? "当前事件的报表" : "Reports for event"}
              className="w-auto max-w-full font-semibold"
              value={selected?.id ?? ""}
              onChange={(e) => {
                if (
                  dirty &&
                  !window.confirm(
                    zh
                      ? "切换报表会丢弃未保存的更改，继续吗？"
                      : "Discard unsaved changes and switch reports?",
                  )
                )
                  return;
                if (dirty) session.clear(current);
                openReport(e.target.value);
              }}
            >
              <option value="">{zh ? "新建分析" : "New analysis"}</option>
              {related.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.favorite ? "★ " : ""}
                  {s.report.name}
                  {s.shared ? (zh ? " · 项目" : " · Project") : ""}
                </option>
              ))}
            </NativeSelect>
          ) : (
            <span className="font-medium text-sm">{zh ? "新建分析" : "New analysis"}</span>
          )}
          {dirty && (
            <button
              type="button"
              className="btn btn-xs btn-ghost text-base-content/70"
              title={zh ? "放弃未保存的更改" : "Discard changes"}
              onClick={() => {
                if (!window.confirm(zh ? "放弃当前未保存的更改？" : "Discard unsaved changes?"))
                  return;
                session.clear(current);
                openReport(current);
              }}
            >
              {zh ? "未保存" : "Unsaved"} <X size={12} />
            </button>
          )}
          {selected && (
            <>
              <button
                className="btn btn-sm btn-ghost btn-circle"
                title={zh ? "收藏" : "Favorite"}
                aria-pressed={selected.favorite}
                disabled={library.busy}
                onClick={() =>
                  void library.write({
                    action: "preferences",
                    id: current,
                    favorite: !selected.favorite,
                  })
                }
              >
                <Star size={16} fill={selected.favorite ? "currentColor" : "none"} />
              </button>
            </>
          )}
          {!setup && (
            <div className="ml-auto flex gap-2 flex-wrap">
              <button className="btn btn-sm" onClick={() => setEditor(true)}>
                <Columns3 size={15} />
                {zh ? "编辑字段" : "Edit fields"}
              </button>
              {(!selected || selected.editable !== false) && (
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setName(nameText.slice(0, 48));
                    setShared(!!selected?.shared);
                    setDialog("save");
                  }}
                >
                  <Save size={15} />
                  {zh ? "保存报表" : "Save report"}
                </button>
              )}
              {selected && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      className="btn btn-sm btn-ghost btn-square"
                      aria-label={zh ? "更多操作" : "More actions"}
                      disabled={library.busy}
                    >
                      <Ellipsis size={17} />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-max min-w-44 whitespace-nowrap">
                    <DropdownMenuItem
                      onSelect={() => {
                        setName((nameText + (zh ? " 副本" : " copy")).slice(0, 48));
                        setShared(false);
                        setDialog("copy");
                      }}
                    >
                      <Copy size={15} />
                      {zh ? "复制" : "Copy"}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={async () => {
                        const pinned = !selected.pinned;
                        if (pinned && saved.filter((s) => s.pinned).length >= 6) {
                          toast.error(zh ? "最多固定 6 张报表" : "Pin up to 6 reports");
                          return;
                        }
                        if (await library.write({ action: "preferences", id: current, pinned }))
                          toast.success(
                            pinned
                              ? zh
                                ? "已将保存的报表添加到默认仪表盘"
                                : "Saved report added to default dashboard"
                              : zh
                                ? "已移除"
                                : "Removed",
                          );
                      }}
                    >
                      <LayoutDashboard size={15} />
                      {selected?.pinned
                        ? zh
                          ? "从仪表盘移除"
                          : "Unpin"
                        : zh
                          ? "添加到仪表盘"
                          : "Add to dashboard"}
                    </DropdownMenuItem>
                    {selected.pinned && (
                      <DropdownMenuItem asChild>
                        <a href={appBase + "projects/" + projectId + "/overview/default"}>
                          <LayoutDashboard size={15} />
                          {zh ? "查看仪表盘" : "View dashboard"}
                        </a>
                      </DropdownMenuItem>
                    )}
                    {selected.editable !== false && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => setDialog("delete")}
                        >
                          <Trash2 size={15} />
                          {zh ? "删除报表" : "Delete report"}
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          )}
        </div>
      )}
      {setup ? (
        <>
          {Object.values(filters).some(Boolean) && (
            <div className="flex flex-wrap gap-2 items-center">
              {Object.entries(filters).map(([k, v]) => (
                <button
                  key={k}
                  className="btn btn-sm"
                  onClick={() =>
                    change({
                      filters: Object.fromEntries(
                        Object.entries(filters).filter(([id]) => id !== k),
                      ),
                    })
                  }
                >
                  {label(k)} = {v}
                  <X size={14} />
                </button>
              ))}
            </div>
          )}
          {config.isPending ? (
            <div className="skeleton h-64" />
          ) : config.error ? (
            <ReportQueryError
              error={config.error}
              scope="fields"
              retry={() => void config.refetch()}
              days={days}
              shorten={shorten}
            />
          ) : (
            <ReportFields
              inline
              onDraft={(draft) => {
                setDraftChanged(true);
                setReport({ ...report, fields: draft });
              }}
              fields={fields}
              attributes={attributes}
              numbers={numbers}
              close={() => setSetup(false)}
              apply={(fields) => {
                change({ fields });
                setSetup(false);
              }}
            />
          )}
        </>
      ) : (
        <>
          <section className="card card-border bg-base-100 min-w-0 overflow-hidden">
            <div className="flex flex-wrap gap-2 items-center border-b border-base-200 p-4">
              {Object.entries(filters).map(([key, value]) => (
                <div className="flex gap-1 items-center max-w-full" key={key}>
                  <NativeSelect
                    aria-label={title(key)}
                    className={selectClass}
                    value={value}
                    onChange={(e) => filter(key, e.target.value)}
                  >
                    <option value="">
                      {title(key)} · {zh ? "全部" : "All"}
                    </option>
                    {[...new Set([...(values.get(key) ?? []), value])]
                      .filter(Boolean)
                      .sort()
                      .map((v) => (
                        <option key={v} value={v}>
                          {title(key)} · {display(v)}
                        </option>
                      ))}
                  </NativeSelect>
                  <button
                    className="btn btn-xs btn-circle btn-ghost"
                    title={(zh ? "移除 " : "Remove ") + title(key)}
                    onClick={() =>
                      change({
                        filters: Object.fromEntries(
                          Object.entries(filters).filter(([k]) => k !== key),
                        ),
                      })
                    }
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
              {Object.entries(excludes).flatMap(([key, list]) =>
                list.map((value) => (
                  <button
                    key={`exclude:${key}:${value}`}
                    type="button"
                    className="btn btn-xs btn-soft btn-warning gap-1"
                    title={(zh ? "取消排除 " : "Remove exclusion ") + title(key)}
                    onClick={() => toggleExclude(key, value)}
                  >
                    <span>
                      {title(key)} ≠ {display(value)}
                    </span>
                    <X size={12} />
                  </button>
                )),
              )}
              <NativeSelect
                aria-label={zh ? "添加筛选" : "Add filter"}
                value=""
                className={selectClass + " select-ghost"}
                onChange={(e) => filter(e.target.value, "")}
              >
                <option value="" disabled>
                  ＋ {zh ? "添加筛选" : "Add filter"}
                </option>
                {attributes.map((k) => (
                  <option value={k} disabled={Object.hasOwn(filters, k)} key={k}>
                    {label(k)}
                  </option>
                ))}
              </NativeSelect>
              {(Object.keys(filters).length > 0 || Object.keys(excludes).length > 0) && (
                <button
                  className="btn btn-xs btn-ghost"
                  onClick={() => change({ filters: {}, excludes: {} })}
                >
                  {zh ? "清空筛选" : "Clear"}
                </button>
              )}
              <button
                type="button"
                aria-pressed={compare}
                onClick={() => setCompare((prev) => !prev)}
                className={
                  compare
                    ? "ml-auto btn btn-sm btn-soft btn-primary"
                    : "ml-auto btn btn-sm btn-ghost text-base-content/75"
                }
              >
                <GitCompareArrows size={14} aria-hidden="true" />
                {zh ? "对比上一周期" : "Compare previous"}
              </button>
            </div>
            {config.error && !tooLong && !result.error && (
              <div className="m-4">
                <ReportQueryError
                  error={config.error}
                  scope="fields"
                  retry={() => void config.refetch()}
                  days={days}
                  shorten={shorten}
                />
              </div>
            )}
            {tooLong ? (
              <div role="status" className="alert alert-info m-4">
                <span>
                  {zh
                    ? "此报表最多支持 7 天。要查看更长时间，请只保留一个分组并清空筛选。"
                    : "This report supports up to 7 days. For longer ranges, keep one group and clear filters."}
                </span>
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    context ? context.update({ timePreset: "7d" }) : change({ days: 7 })
                  }
                >
                  {zh ? "切换到最近 7 天" : "Switch to last 7 days"}
                </button>
              </div>
            ) : result.error ? (
              <div className="m-4">
                <ReportQueryError
                  error={result.error}
                  retry={() => void result.refetch()}
                  days={days}
                  shorten={shorten}
                />
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:flex sm:overflow-x-auto">
                  {chartMetrics.map(({ id }) => {
                    const currentVal = typeof total[id] === "number" ? Number(total[id]) : null;
                    const prevTotal = comparison.data?.total;
                    const prevVal =
                      prevTotal && typeof prevTotal[id] === "number" ? Number(prevTotal[id]) : null;
                    const delta = compare ? periodChange(currentVal, prevVal, false) : null;
                    return (
                      <button
                        key={id}
                        className="flex-1 min-w-0 sm:min-w-44 text-left border-b-2 border-transparent aria-pressed:border-primary aria-pressed:bg-primary/5 hover:bg-base-200/50 py-3 px-3 sm:px-5"
                        aria-pressed={id === metric}
                        onClick={() => change({ metric: id, sort: id, asc: false })}
                      >
                        <div className="text-sm text-base-content/70 truncate">{title(id)}</div>
                        <div className="mt-1 font-semibold tracking-tight tabular-nums text-base xl:text-xl truncate">
                          {format(id, total[id])}
                        </div>
                        {compare && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-base-content/65 tabular-nums">
                            {comparison.isPending ? (
                              <span className="skeleton inline-block h-4 w-24" />
                            ) : (
                              <>
                                <span>
                                  {zh ? "上一周期" : "Prev"} {format(id, prevTotal?.[id])}
                                </span>
                                <ReportDeltaBadge change={delta} />
                              </>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
                <ReportChart
                  shorten={shorten}
                  project={projectId}
                  end={reportEnd}
                  report={scoped}
                  data={result.data}
                  comparison={compare ? comparison.data : undefined}
                  pending={result.isPending}
                  attributes={attributes}
                  title={title}
                  change={change}
                />
              </>
            )}
          </section>
          <section className="card card-border bg-base-100 min-w-0">
            <div className="flex items-center flex-wrap gap-2 p-4">
              <h2 className="font-semibold mr-2">
                {zh ? "分组明细" : "Breakdown"}{" "}
                {!tooLong && !result.error && result.data && (
                  <span className="text-sm text-base-content/70 font-normal">{rows.length}</span>
                )}
              </h2>
              {fields
                .filter((f) => !isMetric(f.id))
                .map(({ id }) => (
                  <button
                    key={id}
                    className="btn btn-xs"
                    title={zh ? "移除分组" : "Remove group"}
                    onClick={() => change({ fields: fields.filter((f) => f.id !== id) })}
                  >
                    {title(id)}
                    <X size={12} />
                  </button>
                ))}
              <button className="btn btn-sm btn-ghost" onClick={() => setEditor(true)}>
                <Plus size={14} />
                {zh ? "分组" : "Group"}
              </button>
              <button
                className="ml-auto btn btn-ghost btn-sm"
                disabled={!rows.length}
                onClick={download}
              >
                <Download size={15} />
                CSV
              </button>
            </div>
            {!tooLong && !result.error && (
              <>
                <div className="overflow-x-auto">
                  <table className="table tabular-nums whitespace-nowrap">
                    <thead className="bg-base-200/60 text-base-content/70">
                      <tr>
                        {fields.map(({ id }) => (
                          <th
                            key={id}
                            className={isMetric(id) ? "text-right" : ""}
                            aria-sort={sort === id ? (asc ? "ascending" : "descending") : "none"}
                          >
                            <button
                              className="inline-flex items-center gap-1 cursor-pointer hover:text-base-content"
                              onClick={() =>
                                change({ sort: id, asc: sort === id ? !asc : !isMetric(id) })
                              }
                            >
                              {title(id)}
                              {sort === id &&
                                (asc ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
                            </button>
                          </th>
                        ))}
                        <th>{zh ? "样本" : "Samples"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sorted.slice(0, limit).map((r, i) => {
                        const request = sampleRequest(projectId, reportEnd, scoped, r);
                        return (
                          <tr key={i} className="hover:bg-base-200/50">
                            {fields.map(({ id }) => {
                              if (isMetric(id)) {
                                const rawVal = typeof r[id] === "number" ? Number(r[id]) : 0;
                                const peak = metricMax.get(id) ?? 0;
                                const pct =
                                  peak > 0 && rawVal > 0
                                    ? Math.min(100, Math.max(2, (rawVal / peak) * 100))
                                    : 0;
                                return (
                                  <td key={id} className="relative text-right overflow-hidden">
                                    {pct > 0 && (
                                      <span
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-y-1 right-1 rounded-selector bg-primary/10 transition-[width] duration-200"
                                        style={{ width: `calc(${pct.toFixed(1)}% - 0.5rem)` }}
                                      />
                                    )}
                                    <span
                                      className={`relative z-10 ${sort === id ? "font-semibold" : ""}`}
                                    >
                                      {format(id, r[id])}
                                    </span>
                                  </td>
                                );
                              }
                              const cellVal = String(r[id] ?? "");
                              const isIncluded = filters[id] === cellVal;
                              const isExcluded = Boolean(excludes[id]?.includes(cellVal));
                              return (
                                <td key={id}>
                                  <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                      <button
                                        type="button"
                                        className="cursor-pointer hover:underline underline-offset-4 text-left"
                                      >
                                        {format(id, r[id])}
                                      </button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent
                                      align="start"
                                      className="w-max min-w-36 whitespace-nowrap"
                                    >
                                      <DropdownMenuItem onSelect={() => includeOnly(id, cellVal)}>
                                        <Filter size={14} />
                                        {isIncluded
                                          ? zh
                                            ? "取消仅看此项"
                                            : "Remove filter"
                                          : zh
                                            ? "仅看此项"
                                            : "Include only"}
                                      </DropdownMenuItem>
                                      <DropdownMenuItem onSelect={() => toggleExclude(id, cellVal)}>
                                        <Ban size={14} />
                                        {isExcluded
                                          ? zh
                                            ? "取消排除此项"
                                            : "Remove exclusion"
                                          : zh
                                            ? "排除此项"
                                            : "Exclude"}
                                      </DropdownMenuItem>
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                </td>
                              );
                            })}
                            <td>
                              <button
                                className="link link-hover text-primary disabled:text-base-content/40 disabled:cursor-not-allowed"
                                disabled={!request}
                                onClick={() => setSample(request)}
                              >
                                {zh ? "查看样本" : "Samples"}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    {rows.length > 0 && (
                      <tfoot className="bg-base-200/70 font-semibold border-t border-base-300 text-base-content">
                        <tr>
                          {fields.map(({ id }) => (
                            <td key={id} className={isMetric(id) ? "text-right" : ""}>
                              {isMetric(id)
                                ? id === "share"
                                  ? "100%"
                                  : format(id, total[id])
                                : id === firstDimensionId
                                  ? zh
                                    ? "合计"
                                    : "Total"
                                  : "—"}
                            </td>
                          ))}
                          <td className="text-base-content/50 font-normal">—</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
                {result.data && !rows.length && (
                  <div className="text-center p-6">
                    {zh ? "没有符合条件的数据" : "No matching events"}{" "}
                    <button
                      className="btn btn-sm"
                      onClick={() => change({ filters: {}, excludes: {} })}
                    >
                      {zh ? "清空筛选" : "Clear filters"}
                    </button>
                  </div>
                )}
                {rows.length > limit && (
                  <button
                    className="btn btn-ghost btn-sm mx-auto"
                    onClick={() => setLimit(limit + 20)}
                  >
                    {zh ? "加载更多" : "Load more"}
                  </button>
                )}
                <div className="px-5 py-3 text-xs text-base-content/70">
                  {demo
                    ? zh
                      ? "演示数据"
                      : "Demo data"
                    : zh
                      ? "采集样本 · 按事件 ID 近似去重，未按采样率估算"
                      : "Observed events · Approximate distinct IDs, unweighted"}
                  {result.data?.raw &&
                    (zh ? " · 仅包含保留期内的原始事件" : " · Retained raw events only")}
                  {zh
                    ? " · 人数和会话数按组独立去重"
                    : " · Users and sessions are distinct within each group"}
                </div>
              </>
            )}
          </section>
        </>
      )}
      {sample && (
        <ReportSamples
          filters={sample.filters}
          title={info.displayName}
          conditions={Object.entries(sample.predicates).map(
            ([id, value]) => title(id) + " = " + display(value),
          )}
          close={() => setSample(undefined)}
        />
      )}
      {editor && (
        <ReportFields
          fields={fields}
          attributes={attributes}
          numbers={numbers}
          rank={rank}
          close={() => setEditor(false)}
          apply={(fields, rank) => {
            change({ fields, rank });
            setEditor(false);
          }}
        />
      )}
      <Dialog
        open={!!dialog}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
      >
        <DialogContent>
          <DialogTitle>
            {dialog === "delete"
              ? zh
                ? "删除报表"
                : "Delete report"
              : dialog === "copy"
                ? zh
                  ? "复制报表"
                  : "Copy report"
                : zh
                  ? "保存报表"
                  : "Save report"}
          </DialogTitle>
          <DialogDescription>
            {dialog === "delete"
              ? nameText +
                (selected?.shared
                  ? zh
                    ? " · 所有项目成员将无法访问"
                    : " · Removes it for all members"
                  : "")
              : demo
                ? zh
                  ? "报表配置保存在当前浏览器中。"
                  : "Reports are saved in this browser."
                : shared
                  ? zh
                    ? "所有项目成员可查看报表及筛选条件。"
                    : "All project members can view the report and filters."
                  : zh
                    ? "仅自己可见，可跨设备访问。"
                    : "Only you can view this report across devices."}
          </DialogDescription>
          {dialog !== "delete" && library.canShare && (dialog === "copy" || !base) && (
            <NativeSelect
              aria-label={zh ? "保存位置" : "Visibility"}
              value={shared ? "project" : "private"}
              onChange={(e) => setShared(e.target.value === "project")}
            >
              <option value="private">{zh ? "个人报表" : "Personal report"}</option>
              <option value="project">{zh ? "项目报表" : "Project report"}</option>
            </NativeSelect>
          )}
          {dialog !== "delete" && (
            <Input
              aria-label={zh ? "报表名称" : "Report name"}
              value={name}
              maxLength={48}
              onChange={(e) => setName(e.target.value)}
            />
          )}
          <DialogFooter>
            <button className="btn" onClick={() => setDialog(null)}>
              {zh ? "取消" : "Cancel"}
            </button>
            <button
              className={dialog === "delete" ? "btn btn-error" : "btn btn-primary"}
              disabled={library.busy || (dialog !== "delete" && !name.trim())}
              onClick={confirm}
            >
              {dialog === "delete" ? (zh ? "删除" : "Delete") : zh ? "保存" : "Save"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ConsolePage>
  );
}

function ReportDeltaBadge({ change }: { change: number | null }) {
  if (change === null || !Number.isFinite(change)) {
    return (
      <span className="inline-flex items-center rounded-selector bg-base-200/80 px-1.5 py-0.5 text-[11px] font-medium text-base-content/65">
        {zh ? "无对比" : "No comparison"}
      </span>
    );
  }
  const rounded = Number(change.toFixed(1));
  const Icon = rounded > 0 ? ArrowUp : rounded < 0 ? ArrowDown : Minus;
  const tone =
    rounded === 0 ? "bg-base-200/80 text-base-content/70" : "bg-primary/10 text-base-content/85";
  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-selector px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${tone}`}
    >
      <Icon className="size-3 shrink-0 text-primary" aria-hidden="true" />
      <span>{Math.abs(rounded).toFixed(1)}%</span>
    </span>
  );
}
