import { tr } from "@/i18n/sessions";
import { formatLocale } from "@/i18n";
import { analysisReturnHref } from "@/features/analytics/investigationLinks";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  AlertTriangleIcon,
  ArrowDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Clock3Icon,
  CopyIcon,
  ServerOffIcon,
  UsersIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AsyncError } from "@/components/ui/AsyncState";
import {
  ConsoleFilterBar,
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
} from "@/components/layout/ConsolePage";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAnalysisContext } from "@/features/filters/AnalysisContextBar";
import { formatAbsoluteTime, formatRelativeTime } from "@/features/issues/issueTime";
import {
  performanceRating,
  ratingLabel,
  type PerformanceRating,
} from "@/features/performance/score";
import {
  getSessions,
  type SessionFilters,
  type SessionSort,
  type SessionSummary,
  type SessionsResponse,
} from "@/lib/api/sessions";
import { useRouteProject } from "@/lib/projects/useRouteProject";
import type { Project } from "@/lib/api/projects";
import { searchErrorFrom } from "@/lib/api/search";
import { equalsTerm, foldIntoQuery, textTerm } from "@/lib/search/legacy";
import { joinQuery, splitQuery } from "@/lib/search/terms";
import { cn } from "@/lib/utils";
import { SessionClientMeta } from "./SessionClientMeta";
import { SessionFilterComposer } from "./SessionFilterComposer";
import { sessionDetailHrefFromList } from "./sessionNavigation";
import { SessionSignals } from "./SessionSignals";
import { rollingRangeEnd } from "@/lib/filters/timeRange";
import { writeClipboardText } from "@/lib/clipboard";

export function SessionsPage() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const { project, isLoading } = useRouteProject(projectId);
  if (isLoading) return <SessionsSkeleton />;
  if (!project) {
    return (
      <ConsolePage width="narrow">
        <Empty className="min-h-80 border border-base-300">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersIcon />
            </EmptyMedia>
            <EmptyTitle>{tr("还没有可分析的会话")}</EmptyTitle>
            <EmptyDescription>
              {tr("创建项目并接入浏览器 SDK 后，会话会自动汇聚在这里。")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </ConsolePage>
    );
  }
  return <ProjectSessions project={project} />;
}

function ProjectSessions({ project }: { project: Project }) {
  const analysisContext = useAnalysisContext();
  const fallbackTo = useMemo(() => rollingRangeEnd(), []);
  const contextFrom = analysisContext?.from ?? new Date(fallbackTo.getTime() - 24 * 60 * 60 * 1000);
  const contextTo = analysisContext?.to ?? fallbackTo;
  const initial = useMemo(() => readSessionListSearch(), []);
  const [filters, setFilters] = useState<SessionFilters>(() => ({
    projectId: project.id,
    from: contextFrom,
    to: contextTo,
    environment: analysisContext?.environment,
    q: initial.q,
    signal: "all",
    sort: initial.sort,
    page: initial.page,
  }));
  const effectiveFilters = {
    ...filters,
    projectId: project.id,
    from: contextFrom,
    to: contextTo,
    environment: analysisContext?.environment,
  };
  const query = useQuery({
    queryKey: ["sessions", effectiveFilters],
    queryFn: ({ signal }) => getSessions(effectiveFilters, signal),
  });
  const navigate = useNavigate();
  // Links from before rows opened the detail page carried ?preview=<id>: open that session.
  const legacyPreview = query.data?.sessions.find(
    (session) => session.sessionId === initial.preview,
  );
  useEffect(() => {
    syncSessionListSearch(filters);
  }, [filters]);
  useEffect(() => {
    if (!legacyPreview) return;
    void navigate({ href: sessionDetailHrefFromList(project.id, legacyPreview), replace: true });
  }, [legacyPreview, navigate, project.id]);
  const update = (patch: Partial<SessionFilters>) => {
    setFilters((current) => ({
      ...current,
      ...patch,
      projectId: project.id,
      page: patch.page ?? 1,
    }));
  };
  const toggleQueryTerm = (term: string) => {
    const terms = splitQuery(filters.q ?? "");
    const next = terms.includes(term) ? terms.filter((item) => item !== term) : [...terms, term];
    update({ q: joinQuery(next) });
  };
  const openSession = (session: SessionSummary, newTab: boolean) => {
    const href = sessionDetailHrefFromList(project.id, session);
    if (newTab)
      window.open(
        import.meta.env.VITE_DEMO_MODE === "true" ? import.meta.env.BASE_URL + href.slice(1) : href,
        "_blank",
        "noopener",
      );
    else void navigate({ href });
  };
  return (
    <ConsolePage width="fluid">
      <ConsolePageHeader
        title={tr("会话")}
        description={tr("按会话还原用户的访问过程，包括行为、错误、API 请求与性能数据。")}
        breadcrumbs={
          analysisReturnHref(project.id, window.location.search)
            ? [
                {
                  label: tr("返回分析"),
                  href: analysisReturnHref(project.id, window.location.search)!,
                },
                { label: tr("会话") },
              ]
            : undefined
        }
      />

      <ConsoleFilterBar
        primary={
          <div className="session-filter-bar" aria-label={tr("会话筛选")}>
            <SessionFilterComposer
              filters={effectiveFilters}
              facets={query.data?.facets}
              sessions={query.data?.sessions}
              error={searchErrorFrom(query.error)}
              onChange={update}
            />
            <Select
              value={filters.sort}
              onValueChange={(value) => update({ sort: value as SessionFilters["sort"] })}
            >
              <SelectTrigger aria-label={tr("会话排序")} className="session-sort-trigger">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="latest">{tr("最近活跃")}</SelectItem>
                  <SelectItem value="duration">{tr("会话时长")}</SelectItem>
                  <SelectItem value="events">{tr("事件数量")}</SelectItem>
                  <SelectItem value="errors">{tr("错误数量")}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            {hasSessionFilters(filters) ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  update({
                    q: undefined,
                    release: undefined,
                    browser: undefined,
                    deviceType: undefined,
                    country: undefined,
                    route: undefined,
                    search: undefined,
                    signal: "all",
                    minimumEvents: undefined,
                    minimumDuration: undefined,
                  })
                }
              >
                {tr("清除筛选")}
              </Button>
            ) : null}
          </div>
        }
      />

      <ConsolePageContent className="grid gap-6">
        {query.data ? (
          <SessionOverview
            data={query.data}
            activeQuery={filters.q}
            onToggleTerm={toggleQueryTerm}
          />
        ) : null}
        {query.isLoading ? <SessionsSkeleton compact /> : null}
        {query.error ? (
          <AsyncError
            error={query.error}
            title={tr("无法加载会话")}
            remediation={tr("筛选条件已保留；请缩短时间范围或检查 ClickHouse 查询服务。")}
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {query.data?.sessions.length ? (
          <div className="sessions-workspace">
            <SessionTable
              sessions={query.data.sessions}
              projectId={project.id}
              sort={filters.sort}
              onSortChange={(sort) => update({ sort })}
              onOpen={openSession}
            />
          </div>
        ) : null}
        {query.data && query.data.sessions.length === 0 ? (
          <Empty className="min-h-80 border border-base-300">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ServerOffIcon />
              </EmptyMedia>
              <EmptyTitle>{tr("没有匹配的会话")}</EmptyTitle>
              <EmptyDescription>
                {tr("尝试扩大时间范围，或清除筛选条件后重新查看。")}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="flex flex-wrap justify-center gap-2">
                {hasSessionFilters(filters) ? (
                  <Button variant="outline" onClick={() => update({ q: undefined })}>
                    {tr("清除筛选")}
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  onClick={() => analysisContext?.update({ timePreset: "7d" })}
                >
                  {tr("查看过去 7 天")}
                </Button>
              </div>
            </EmptyContent>
          </Empty>
        ) : null}
        {query.data?.sessions.length ? (
          <footer className="sessions-pagination">
            <span>
              {tr("第 ")}
              {filters.page}
              {tr(" 页 · 本页")} {tr("{0} 个会话", query.data.sessions.length)}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={filters.page === 1}
                onClick={() => update({ page: filters.page - 1 })}
              >
                <ChevronLeftIcon data-icon="inline-start" />
                {tr("上一页")}
              </Button>
              <Button
                variant="outline"
                disabled={!query.data.hasMore}
                onClick={() => update({ page: filters.page + 1 })}
              >
                {tr("下一页")}
                <ChevronRightIcon data-icon="inline-end" />
              </Button>
            </div>
          </footer>
        ) : null}
      </ConsolePageContent>
    </ConsolePage>
  );
}

function SessionOverview({
  data,
  activeQuery,
  onToggleTerm,
}: {
  data: SessionsResponse;
  activeQuery?: string;
  onToggleTerm: (term: string) => void;
}) {
  const errorSessions = data.sessions.filter((session) => session.errors > 0).length;
  const apiFailureSessions = data.sessions.filter((session) => session.apiFailures > 0).length;
  const averageDuration = data.sessions.length
    ? Math.round(
        data.sessions.reduce((total, session) => total + session.durationSeconds, 0) /
          data.sessions.length,
      )
    : 0;
  const terms = splitQuery(activeQuery ?? "");
  const errorActive = terms.includes("errors:>0");
  const apiFailureActive = terms.includes("api_failures:>0");

  return (
    <section
      className="stats stats-vertical sm:stats-horizontal w-full rounded-box border border-base-300 bg-base-100"
      aria-label={tr("本页会话摘要")}
    >
      <div className="stat px-5 py-4">
        <div className="stat-title flex items-center gap-1.5 text-base-content/70">
          <UsersIcon className="size-4" aria-hidden="true" />
          <span>{tr("本页会话")}</span>
        </div>
        <div className="stat-value text-2xl tabular-nums">{data.sessions.length}</div>
        <div className="stat-desc text-base-content/60">{tr("当前页统计")}</div>
      </div>

      <button
        type="button"
        className={cn(
          "stat px-5 py-4 text-left transition-colors hover:bg-base-200/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary",
          errorActive && "bg-base-200/80",
        )}
        aria-pressed={errorActive}
        onClick={() => onToggleTerm("errors:>0")}
      >
        <div className="stat-title flex items-center gap-1.5 text-base-content/70">
          <AlertTriangleIcon className="size-4" aria-hidden="true" />
          <span>{tr("错误会话")}</span>
        </div>
        <div className={cn("stat-value text-2xl tabular-nums", errorSessions > 0 && "text-error")}>
          {errorSessions}
        </div>
        <div className="stat-desc text-base-content/60">
          {errorActive ? tr("已筛选 · 点击取消") : tr("点击筛选含错误会话")}
        </div>
      </button>

      <button
        type="button"
        className={cn(
          "stat px-5 py-4 text-left transition-colors hover:bg-base-200/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary",
          apiFailureActive && "bg-base-200/80",
        )}
        aria-pressed={apiFailureActive}
        onClick={() => onToggleTerm("api_failures:>0")}
      >
        <div className="stat-title flex items-center gap-1.5 text-base-content/70">
          <ServerOffIcon className="size-4" aria-hidden="true" />
          <span>{tr("API 失败会话")}</span>
        </div>
        <div
          className={cn(
            "stat-value text-2xl tabular-nums",
            apiFailureSessions > 0 && "text-warning",
          )}
        >
          {apiFailureSessions}
        </div>
        <div className="stat-desc text-base-content/60">
          {apiFailureActive ? tr("已筛选 · 点击取消") : tr("点击筛选 API 失败会话")}
        </div>
      </button>

      <div className="stat px-5 py-4">
        <div className="stat-title flex items-center gap-1.5 text-base-content/70">
          <Clock3Icon className="size-4" aria-hidden="true" />
          <span>{tr("平均时长")}</span>
        </div>
        <div className="stat-value text-2xl tabular-nums">{formatDuration(averageDuration)}</div>
        <div className="stat-desc text-base-content/60">{tr("本页会话平均持续时间")}</div>
      </div>
    </section>
  );
}

function SessionTable({
  sessions,
  projectId,
  sort,
  onSortChange,
  onOpen,
}: {
  sessions: SessionSummary[];
  projectId: string;
  sort: SessionSort;
  onSortChange: (sort: SessionSort) => void;
  /** Opens the session's detail page, in a new tab for a modified or middle click. */
  onOpen: (session: SessionSummary, newTab: boolean) => void;
}) {
  const sortableHead = (target: SessionSort, label: string, align: "left" | "right" = "left") => (
    <TableHead
      className={align === "right" ? "text-right" : undefined}
      aria-sort={sort === target ? "descending" : undefined}
    >
      <button
        type="button"
        className={cn("session-sort-head", align === "right" && "justify-end")}
        data-active={sort === target || undefined}
        onClick={() => onSortChange(target)}
      >
        <span>{label}</span>
        {sort === target ? (
          <ArrowDownIcon className="size-3.5 shrink-0" aria-hidden="true" />
        ) : null}
      </button>
    </TableHead>
  );

  return (
    <Card className="session-table-card">
      <CardHeader className="border-b">
        <CardTitle>{tr("全部会话")}</CardTitle>
        <CardDescription>
          {tr("点击会话可查看完整时间线；按住 Cmd/Ctrl 点击在新标签页打开。")}
        </CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        <Table className="session-table">
          <TableHeader>
            <TableRow>
              <TableHead>{tr("访客 / 会话")}</TableHead>
              {sortableHead("latest", tr("最近活跃"))}
              <TableHead>{tr("访问路径")}</TableHead>
              <TableHead className="text-right">LCP</TableHead>
              <TableHead>{tr("客户端")}</TableHead>
              <TableHead>{tr("异常信号")}</TableHead>
              {sortableHead("duration", tr("时长"), "right")}
              {sortableHead("events", tr("事件"), "right")}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sessions.map((session) => {
              const identity = session.userId || session.visitorId || tr("未知");
              const isUser = Boolean(session.userId);
              const lcpRating = performanceRating(session.lcp ?? null, "LCP");
              const singleRoute = !session.exitRoute || session.exitRoute === session.entryRoute;

              return (
                <TableRow
                  key={session.sessionId}
                  className="session-row cursor-pointer"
                  onClick={(event) => onOpen(session, event.metaKey || event.ctrlKey)}
                  onAuxClick={(event) => {
                    if (event.button === 1) onOpen(session, true);
                  }}
                >
                  <TableCell>
                    <span className="session-identity-cell">
                      {/* A real link, so keyboard, Cmd/Ctrl-click and middle-click behave as links do. */}
                      <a
                        className="session-identity"
                        href={sessionDetailHrefFromList(projectId, session)}
                        aria-label={tr("查看会话 {0} 的详情", shortID(session.sessionId))}
                        onClick={(event) => event.stopPropagation()}
                        onAuxClick={(event) => event.stopPropagation()}
                      >
                        <strong title={identity}>
                          {isUser ? tr("用户") : tr("访客")} {formatIdentity(identity)}
                        </strong>
                        <span title={session.sessionId}>
                          {tr("会话")} {shortID(session.sessionId)}
                        </span>
                      </a>
                      <button
                        type="button"
                        className="session-copy-id btn btn-ghost btn-xs btn-square"
                        aria-label={tr("复制会话 ID")}
                        title={tr("复制会话 ID")}
                        onClick={(event) => {
                          event.stopPropagation();
                          void writeClipboardText(session.sessionId).then(
                            () => toast.success(tr("已复制会话 ID")),
                            () => toast.error(tr("复制失败，请手动复制")),
                          );
                        }}
                      >
                        <CopyIcon aria-hidden="true" className="size-3.5" />
                      </button>
                    </span>
                  </TableCell>
                  <TableCell>
                    <div
                      className="session-time"
                      title={`${formatAbsoluteTime(session.startedAt)} – ${formatAbsoluteTime(session.endedAt)}`}
                    >
                      <time dateTime={session.endedAt}>{formatRelativeTime(session.endedAt)}</time>
                      <span>{formatShortTime(session.endedAt)}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="session-route">
                      <strong title={session.entryRoute || tr("未知入口")}>
                        {session.entryRoute || tr("未知入口")}
                      </strong>
                      {singleRoute ? (
                        <span>
                          {session.pageViews}
                          {tr(" 个页面")}
                        </span>
                      ) : (
                        <span title={session.exitRoute}>
                          → {session.exitRoute} · {session.pageViews}
                          {tr(" 页")}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <SessionLcpCell milliseconds={session.lcp} rating={lcpRating} />
                  </TableCell>
                  <TableCell>
                    <SessionClientMeta
                      country={session.country}
                      deviceType={session.deviceType}
                      browser={session.browser}
                      className="text-sm text-base-content/70"
                    />
                  </TableCell>
                  <TableCell>
                    <SessionSignals session={session} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatDuration(session.durationSeconds)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{session.events}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function SessionLcpCell({
  milliseconds,
  rating,
}: {
  milliseconds?: number;
  rating: PerformanceRating;
}) {
  if (milliseconds === undefined) {
    return <span className="text-base-content/50">—</span>;
  }
  const valueTone =
    rating === "poor"
      ? "text-error font-medium"
      : rating === "needs-improvement"
        ? "text-warning font-medium"
        : "text-base-content";
  const labelTone =
    rating === "poor"
      ? "text-error"
      : rating === "needs-improvement"
        ? "text-warning"
        : "text-base-content/55";
  return (
    <div className="inline-flex flex-col items-end gap-0.5 leading-tight">
      <span className={valueTone}>{formatLCP(milliseconds)}</span>
      {rating !== "unknown" ? (
        <span className={cn("text-xs", labelTone)}>{ratingLabel(rating)}</span>
      ) : null}
    </div>
  );
}

function SessionsSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={compact ? "flex flex-col gap-2" : "sessions-page"}
      aria-label={tr("正在加载会话")}
    >
      <Skeleton className="h-24" />
      <Skeleton className="h-12" />
      <Skeleton className="h-96" />
    </div>
  );
}

function numberValue(value: string) {
  const parsed = Number(value);
  return value && Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

/**
 * Reads the list's URL. The old one-field parameters (release=, signal=, minimumEvents=, …)
 * become conditions of the search query, which the box shows as text; only `q`, sort and page
 * are written back.
 */
function readSessionListSearch() {
  const parameters = new URLSearchParams(window.location.search);
  const signal = parameters.get("signal");
  const sort = parameters.get("sort");
  const page = Number(parameters.get("page"));
  const minimumEvents = numberValue(parameters.get("minimumEvents") ?? "");
  const minimumDuration = numberValue(parameters.get("minimumDuration") ?? "");
  const value = (key: string) => parameters.get(key)?.trim() || undefined;
  const signalTerm = {
    error: "errors:>0",
    api_failure: "api_failures:>0",
    slow_api: "slowest_api:>=1s",
    poor_vital: "poor_vitals:>0",
  }[signal ?? ""];
  const q = foldIntoQuery(parameters.get("q")?.trim().slice(0, 1024), [
    value("search") ? textTerm(value("search")!) : undefined,
    signalTerm,
    value("route") ? equalsTerm("route", value("route")!) : undefined,
    value("release") ? equalsTerm("release", value("release")!) : undefined,
    value("browser") ? equalsTerm("browser", value("browser")!) : undefined,
    value("deviceType") ? equalsTerm("device", value("deviceType")!) : undefined,
    value("country") ? equalsTerm("country", value("country")!) : undefined,
    minimumEvents ? `events:>=${minimumEvents}` : undefined,
    minimumDuration ? `duration:>=${minimumDuration}s` : undefined,
  ]);
  return {
    q,
    sort: (["duration", "events", "errors"].includes(sort ?? "")
      ? sort
      : "latest") as SessionFilters["sort"],
    page: Number.isInteger(page) && page > 0 ? page : 1,
    preview: parameters.get("preview") || undefined,
  };
}

function hasSessionFilters(filters: SessionFilters) {
  return Boolean(filters.q);
}

const legacySessionKeys = [
  "release",
  "browser",
  "deviceType",
  "country",
  "route",
  "search",
  "signal",
  "minimumEvents",
  "minimumDuration",
];

function syncSessionListSearch(filters: SessionFilters) {
  const url = new URL(window.location.href);
  for (const key of legacySessionKeys) url.searchParams.delete(key);
  const values: Record<string, string | number | undefined> = {
    q: filters.q,
    sort: filters.sort === "latest" ? undefined : filters.sort,
    page: filters.page === 1 ? undefined : filters.page,
  };
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === "" || value === 0) url.searchParams.delete(key);
    else url.searchParams.set(key, String(value));
  }
  window.history.replaceState({}, "", url);
  window.dispatchEvent(new Event("openrum:urlchange"));
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatIdentity(value: string) {
  if (uuidPattern.test(value)) return shortID(value);
  return value;
}

function shortID(value: string) {
  return value.slice(0, 8);
}

function formatShortTime(value: string) {
  return new Date(value).toLocaleString(formatLocale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDuration(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}m ${seconds % 60}s`
    : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function formatLCP(milliseconds?: number) {
  if (milliseconds === undefined) return "—";
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  return `${(milliseconds / 1000).toFixed(2)} s`;
}
