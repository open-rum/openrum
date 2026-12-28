import { MonitoringEmpty } from "@/components/ui/MonitoringEmpty";
import { appBase } from "@/lib/appBase";
import { tr } from "@/i18n/sessions";
import { formatLocale } from "@/i18n";
import { analysisReturnHref } from "@/features/analytics/investigationLinks";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  ArrowDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  UsersIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AsyncError } from "@/components/ui/AsyncState";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
} from "@/components/layout/ConsolePage";
import { withAppBase } from "@/components/layout/consoleNavigationContext";
import { Button } from "@/components/ui/button";
import {
  Empty,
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
import {
  PageHeaderSkeleton,
  Skeleton,
  SkeletonGroup,
  TableCardSkeleton,
} from "@/components/ui/skeleton";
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
} from "@/lib/api/sessions";
import { useRouteProject } from "@/lib/projects/useRouteProject";
import type { Project } from "@/lib/api/projects";
import { searchErrorFrom } from "@/lib/api/search";
import { equalsTerm, foldIntoQuery, textTerm } from "@/lib/search/legacy";
import { joinTerms, queryTerms } from "@/lib/search/query";
import { cn } from "@/lib/utils";
import { SessionClientMeta } from "./SessionClientMeta";
import { SessionFilterComposer } from "./SessionFilterComposer";
import { sessionDetailHrefFromList } from "./sessionNavigation";
import { SessionSignals } from "./SessionSignals";
import { rollingRangeEnd } from "@/lib/filters/timeRange";
import { writeClipboardText } from "@/lib/clipboard";

const signals = [
  { term: "errors:>0", label: tr("含错误"), color: "bg-error" },
  { term: "api_failures:>0", label: tr("API 失败"), color: "bg-warning" },
  { term: "slowest_api:>=1s", label: tr("慢请求"), color: "bg-warning" },
  { term: "poor_vitals:>0", label: tr("体验较差"), color: "bg-primary" },
];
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
    signal: initial.signal,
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
  const terms = queryTerms(filters.q ?? "");
  const toggleQueryTerm = (term: string) => {
    if (!term) {
      const next = terms.filter((t) => !signals.some((signal) => signal.term === t));
      update({ q: joinTerms(next) || undefined, signal: "all" });
      return;
    }
    const next = terms.includes(term) ? terms.filter((t) => t !== term) : [...terms, term];
    update({ q: joinTerms(next) || undefined });
  };
  const openSession = (session: SessionSummary, newTab: boolean) => {
    const href = sessionDetailHrefFromList(project.id, session);
    if (newTab) window.open(appBase !== "/" ? appBase + href.slice(1) : href, "_blank", "noopener");
    else void navigate({ href });
  };
  return (
    <ConsolePage width="fluid" className="[--page-gap:1rem]">
      <ConsolePageHeader
        title={tr("会话")}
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

      <div className="min-w-0">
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
        </div>
        <div role="group" aria-label={tr("异常信号")} className="mt-2 flex flex-wrap gap-1">
          {[{ term: "", label: tr("全部会话"), color: "" }, ...signals].map(
            ({ term, label, color }) => {
              const active = term
                ? terms.includes(term)
                : filters.signal !== "replay" &&
                  !signals.some((signal) => terms.includes(signal.term));
              return (
                <button
                  key={term}
                  type="button"
                  aria-pressed={active}
                  title={term === "slowest_api:>=1s" ? tr("慢请求 ≥ 1s") : undefined}
                  className={cn(
                    "btn btn-ghost btn-sm gap-1 px-1 text-xs sm:gap-1.5 sm:px-2.5",
                    active
                      ? "bg-primary/15 font-semibold text-base-content"
                      : "font-medium text-base-content/75",
                  )}
                  onClick={() => toggleQueryTerm(term)}
                >
                  {color && (
                    <span
                      aria-hidden
                      className={cn("hidden size-1.5 rounded-full sm:inline-block", color)}
                    />
                  )}
                  {label}
                </button>
              );
            },
          )}
          <button
            type="button"
            aria-pressed={filters.signal === "replay"}
            className={cn(
              "btn btn-ghost btn-sm gap-1 px-1 text-xs sm:gap-1.5 sm:px-2.5",
              filters.signal === "replay"
                ? "bg-primary/15 font-semibold text-base-content"
                : "font-medium text-base-content/75",
            )}
            onClick={() =>
              update({ signal: filters.signal === "replay" ? "all" : "replay" })
            }
          >
            <span
              aria-hidden
              className="hidden size-1.5 rounded-full bg-info sm:inline-block"
            />
            {tr("含回放")}
          </button>
          {hasSessionFilters(filters) && (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto text-xs text-base-content/70"
              onClick={() => update({ q: undefined, signal: "all" })}
            >
              {tr("清除筛选")}
            </Button>
          )}
        </div>
      </div>
      <ConsolePageContent className="grid gap-3">
        {query.isLoading ? <SessionsSkeleton compact /> : null}
        {query.error ? (
          <AsyncError
            error={query.error}
            title={tr("无法加载会话")}
            remediation={tr("筛选条件已保留；请缩短时间范围或检查 ClickHouse 查询服务。")}
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {query.data?.replayFilterTruncated ? (
          <Alert variant="warning">
            <AlertDescription>
              {tr("含回放的复合筛选仅在最近 5,000 个带回放的会话中匹配，请缩小时间范围获取完整结果。")}
            </AlertDescription>
          </Alert>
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
        {query.data && !query.error && !query.data.sessions.length ? (
          <MonitoringEmpty
            icon={UsersIcon}
            {...(filters.page > 1
              ? {
                  title: tr("本页没有会话"),
                  clearLabel: tr("返回第一页"),
                  description: tr("会话列表已更新。"),
                  onClear: () => update({ page: 1 }),
                }
              : hasSessionFilters(filters)
                ? {
                    title: tr("没有匹配的会话"),
                    clearLabel: tr("清除筛选"),
                    description: tr("当前筛选条件下没有结果。"),
                    onClear: () => update({ q: undefined, signal: "all" }),
                  }
                : { title: tr("当前范围没有会话") })}
          />
        ) : null}
        {query.data?.replayFilterTruncated ? (
          <Alert variant="warning">
            <AlertDescription>
              {tr("含回放的复合筛选仅在最近 5,000 个带回放的会话中匹配，请缩小时间范围获取完整结果。")}
            </AlertDescription>
          </Alert>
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
    <div className="session-table-card">
      <Table className="session-table table-sm" aria-label={tr("会话")}>
        <TableHeader>
          <TableRow>
            <TableHead>{tr("身份 / 会话")}</TableHead>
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
                      href={withAppBase(sessionDetailHrefFromList(projectId, session))}
                      aria-label={tr("查看会话 {0} 的详情", shortID(session.sessionId))}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (
                          event.button !== 0 ||
                          event.metaKey ||
                          event.ctrlKey ||
                          event.shiftKey ||
                          event.altKey
                        ) {
                          return;
                        }
                        event.preventDefault();
                        onOpen(session, false);
                      }}
                      onAuxClick={(event) => event.stopPropagation()}
                    >
                      <strong title={identity}>
                        {isUser ? tr("用户") : tr("访客")} {formatIdentity(identity)}
                      </strong>
                      <span title={session.sessionId}>{shortID(session.sessionId)}</span>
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
                    <span title={session.entryRoute}>{session.entryRoute || tr("未知入口")}</span>
                    {!singleRoute && (
                      <>
                        <span aria-hidden className="shrink-0 text-base-content/50">
                          →
                        </span>
                        <span title={session.exitRoute}>{session.exitRoute}</span>
                      </>
                    )}
                    <small className="shrink-0 text-xs text-base-content/60">
                      {session.pageViews}
                      {tr(" 页")}
                    </small>
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <span className="session-mobile-label">LCP </span>
                  <SessionLcpCell milliseconds={session.lcp} rating={lcpRating} />
                </TableCell>
                <TableCell>
                  <SessionClientMeta
                    country={session.country}
                    deviceType={session.deviceType}
                    browser={session.browser}
                    className="flex-nowrap gap-2 text-sm text-base-content/70"
                  />
                </TableCell>
                <TableCell>
                  <SessionSignals session={session} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <span className="session-mobile-label">{tr("时长")} </span>
                  {formatDuration(session.durationSeconds)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <span className="session-mobile-label">{tr("事件")} </span>
                  {session.events}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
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
  return (
    <span className={valueTone} title={ratingLabel(rating)}>
      {formatLCP(milliseconds)}
    </span>
  );
}

function SessionsSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <SkeletonGroup
      className={compact ? "flex flex-col gap-3" : "sessions-page flex flex-col gap-5"}
      aria-label={tr("正在加载会话")}
    >
      {!compact && <PageHeaderSkeleton />}
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-9 flex-1 min-w-56" />
        <Skeleton className="h-9 w-28" />
      </div>
      <TableCardSkeleton rows={7} columns={5} withToolbar={false} />
    </SkeletonGroup>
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
    signal: (signal === "replay" ? "replay" : "all") as SessionFilters["signal"],
    sort: (["duration", "events", "errors"].includes(sort ?? "")
      ? sort
      : "latest") as SessionFilters["sort"],
    page: Number.isInteger(page) && page > 0 ? page : 1,
    preview: parameters.get("preview") || undefined,
  };
}

function hasSessionFilters(filters: SessionFilters) {
  return Boolean(filters.q) || filters.signal === "replay";
}

const legacySessionKeys = [
  "release",
  "browser",
  "deviceType",
  "country",
  "route",
  "search",
  "minimumEvents",
  "minimumDuration",
];

function syncSessionListSearch(filters: SessionFilters) {
  const url = new URL(window.location.href);
  for (const key of legacySessionKeys) url.searchParams.delete(key);
  const values: Record<string, string | number | undefined> = {
    q: filters.q,
    signal: filters.signal === "replay" ? "replay" : undefined,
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
