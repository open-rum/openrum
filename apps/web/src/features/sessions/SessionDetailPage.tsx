import { keepPreviousData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import {
  AlertCircleIcon,
  ArrowRightIcon,
  BracesIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  Clock3Icon,
  CopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FileCode2Icon,
  FileTextIcon,
  FilterIcon,
  GaugeIcon,
  LinkIcon,
  MousePointerClickIcon,
  PanelsTopLeftIcon,
  ScrollTextIcon,
  ServerIcon,
  UserRoundSearchIcon,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { AsyncError } from "@/components/ui/AsyncState";
import {
  ConsoleFilterBar,
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
} from "@/components/layout/ConsolePage";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { HTTPError } from "@/lib/auth/session";
import {
  getSessionTimelinePage,
  type SessionEventKind,
  type SessionSummary,
  type SessionTimelineEvent,
} from "@/lib/api/sessions";
import { formatTerm } from "@/lib/search/terms";
import { resourceTypeLabel, resourceURLParts, formatResourceBytes } from "@/lib/api/resources";
import { resourceTitle } from "./resourceEvent";
import { ResourceTypeIcon } from "@/features/resources/ResourceTypeIcon";
import { cn } from "@/lib/utils";
import {
  performanceRating,
  performanceThresholds,
  ratingBadge,
  ratingLabel,
  type PerformanceRating,
} from "@/features/performance/score";
import type { PerformanceMetricName } from "@/lib/api/performance";
import { SessionClientMeta } from "./SessionClientMeta";
import {
  sessionListReturnHref,
  subscribeSessionLocation,
  updateSessionDetailSearch,
} from "./sessionNavigation";
import { repeatLabel } from "@/features/issues/eventFacts";
import { writeClipboardText } from "@/lib/clipboard";

const visibleKinds = [
  "page",
  "click",
  "custom",
  "error",
  "api",
  "resource",
  "log",
  "performance",
] as const;
type VisibleKind = (typeof visibleKinds)[number];

const kindLabels: Record<VisibleKind, string> = {
  page: "页面",
  click: "点击",
  custom: "自定义",
  error: "错误",
  api: "API",
  resource: "资源",
  log: "日志",
  performance: "性能",
};

export function SessionDetailPage() {
  const { projectId, sessionId } = useParams({ strict: false }) as {
    projectId?: string;
    sessionId?: string;
  };
  const search = useSyncExternalStore(
    subscribeSessionLocation,
    () => window.location.search,
    () => "",
  );
  const parameters = useMemo(() => new URLSearchParams(search), [search]);
  const from = parseDate(parameters.get("from"));
  const to = parseDate(parameters.get("to"));
  const selectedEventId = parameters.get("event") ?? undefined;
  const selectedKinds = parseKinds(parameters.get("types"));
  const apiKinds = toAPIKinds(selectedKinds);
  const validRange = Boolean(
    from && to && from < to && to.getTime() - from.getTime() <= 86_400_000,
  );
  const backHref =
    projectId && from && to ? sessionListReturnHref(projectId, parameters, from, to) : "/sessions";

  const queryClient = useQueryClient();
  const timeline = useInfiniteQuery({
    queryKey: ["session-detail", projectId, sessionId, from, to, apiKinds],
    queryFn: ({ pageParam, signal }) =>
      getSessionTimelinePage(
        {
          projectId: projectId!,
          sessionId: sessionId!,
          from: from!,
          to: to!,
          cursor: pageParam || undefined,
          kinds: apiKinds,
          limit: 100,
        },
        signal,
      ),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
    enabled: Boolean(projectId && sessionId && validRange),
    retry: (attempt, error) => !(error instanceof HTTPError && error.status < 500) && attempt < 2,
  });
  const summary = timeline.data?.pages[0]?.session;
  const events = useMemo(
    () => timeline.data?.pages.flatMap((page) => page.events) ?? [],
    [timeline.data?.pages],
  );
  const loadedCounts = useMemo(() => countByVisibleKind(events), [events]);
  const unfilteredPages = queryClient.getQueryData<typeof timeline.data>([
    "session-detail",
    projectId,
    sessionId,
    from,
    to,
    undefined,
  ]);
  const kindCounts = useMemo(() => {
    if (selectedKinds.length === 0) return loadedCounts;
    const cachedEvents = unfilteredPages?.pages.flatMap((page) => page.events);
    return cachedEvents?.length ? countByVisibleKind(cachedEvents) : loadedCounts;
  }, [loadedCounts, selectedKinds.length, unfilteredPages]);

  const checkedKinds: VisibleKind[] =
    selectedKinds.length === 0 ? [...visibleKinds] : selectedKinds;
  const allChecked = selectedKinds.length === 0;
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = !allChecked && checkedKinds.length > 0;
    }
  }, [allChecked, checkedKinds.length]);

  const toggleKind = (kind: VisibleKind) => {
    const next = checkedKinds.includes(kind)
      ? checkedKinds.filter((item) => item !== kind)
      : [...checkedKinds, kind];
    if (next.length === 0 || next.length === visibleKinds.length) {
      setKinds([]);
    } else {
      setKinds(visibleKinds.filter((item) => next.includes(item)));
    }
  };

  const selected = events.find((event) => event.eventId === selectedEventId) ?? events[0];
  const availability = timeline.data?.pages[0]?.availability;

  useEffect(() => {
    if (
      selectedEventId &&
      !events.some((event) => event.eventId === selectedEventId) &&
      timeline.hasNextPage &&
      !timeline.isFetchingNextPage
    ) {
      void timeline.fetchNextPage();
    }
  }, [events, selectedEventId, timeline]);

  if (!validRange) {
    return (
      <ConsolePage width="fluid">
        <SessionState
          title="会话时间范围无效"
          description="该详情链接缺少准确的会话起止时间，或范围超过 24 小时。请从会话列表重新打开。"
        />
      </ConsolePage>
    );
  }

  if (timeline.error) {
    const status = timeline.error instanceof HTTPError ? timeline.error.status : undefined;
    if (status === 404 || status === 403) {
      return (
        <ConsolePage width="fluid">
          <SessionState
            title={status === 403 ? "没有权限查看该会话" : "会话不存在或数据已过期"}
            description={
              status === 403
                ? "当前账户无法访问这个项目。"
                : "会话可能已被清理、链接范围不正确，或从未成功上报。"
            }
          />
        </ConsolePage>
      );
    }
  }

  const routeSummary = summary
    ? summary.exitRoute && summary.exitRoute !== summary.entryRoute
      ? `${summary.entryRoute || "未知入口"} → ${summary.exitRoute}`
      : summary.entryRoute || "未知入口"
    : undefined;

  const otherSessionsHref = summary ? buildOtherSessionsHref(projectId!, summary) : undefined;
  const totalCount = Object.values(kindCounts).reduce((sum, count) => sum + count, 0);

  return (
    <ConsolePage width="fluid" className="session-detail-page">
      <ConsolePageHeader
        title="会话详情"
        description={
          summary ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
              {otherSessionsHref && (summary.userId || summary.visitorId) ? (
                <a
                  href={otherSessionsHref}
                  className="text-base-content underline decoration-base-content/30 underline-offset-4 transition-colors hover:text-primary hover:decoration-primary"
                  title="查看该用户的其他会话"
                >
                  {summary.userId ? `用户 ${summary.userId}` : `访客 ${summary.visitorId}`}
                </a>
              ) : (
                <span>
                  {summary.userId
                    ? `用户 ${summary.userId}`
                    : `访客 ${summary.visitorId || "未采集"}`}
                </span>
              )}
              <span className="text-base-content/40" aria-hidden="true">
                ·
              </span>
              <span className="font-mono text-base-content">{routeSummary}</span>
              <span className="text-base-content/40" aria-hidden="true">
                ·
              </span>
              <span>
                {formatDateTime(summary.startedAt)} – {formatDateTime(summary.endedAt)}
              </span>
              <span className="text-base-content/40" aria-hidden="true">
                ·
              </span>
              <SessionClientMeta
                country={summary.country}
                deviceType={summary.deviceType}
                browser={summary.browser}
                os={summary.os}
              />
            </div>
          ) : (
            "按页面阶段调查一次连续访问中的行为、错误、请求和性能信号。"
          )
        }
        breadcrumbs={[{ label: "会话", href: backHref }, { label: "会话详情" }]}
        actions={
          summary ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="更多操作">
                  <EllipsisIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => void copyText(summary.sessionId, "已复制会话 ID")}
                >
                  <CopyIcon />
                  复制会话 ID
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => void copyText(window.location.href, "已复制分享链接")}
                >
                  <LinkIcon />
                  复制分享链接
                </DropdownMenuItem>
                {otherSessionsHref ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem asChild>
                      <a href={otherSessionsHref}>
                        <UserRoundSearchIcon />
                        查看其他会话
                      </a>
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />

      <ConsoleFilterBar
        primary={
          <div className="session-kind-filters" role="group" aria-label="筛选时间线事件类型">
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-base-content/80">
              <FilterIcon className="size-4" aria-hidden="true" />
              事件类型
            </span>
            <label
              className={cn("session-kind-check", allChecked && "is-checked")}
              title="切换全部事件类型"
            >
              <input
                ref={selectAllRef}
                type="checkbox"
                className="checkbox checkbox-xs checkbox-primary"
                checked={allChecked}
                onChange={() => setKinds([])}
              />
              <span>全部</span>
              {totalCount > 0 ? (
                <span className="session-kind-check__count">{totalCount}</span>
              ) : null}
            </label>
            <span className="session-kind-divider" aria-hidden="true" />
            {visibleKinds.map((kind) => {
              const Icon = visibleKindIcon(kind);
              const checked = checkedKinds.includes(kind);
              const count = kindCounts[kind];
              return (
                <label
                  key={kind}
                  className={cn(
                    "session-kind-check",
                    checked && "is-checked",
                    !checked && "is-unchecked",
                  )}
                >
                  <input
                    type="checkbox"
                    className="checkbox checkbox-xs checkbox-primary"
                    checked={checked}
                    aria-label={`显示${kindLabels[kind]}事件`}
                    onChange={() => toggleKind(kind)}
                  />
                  <Icon className="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
                  <span>{kindLabels[kind]}</span>
                  {count > 0 ? <span className="session-kind-check__count">{count}</span> : null}
                </label>
              );
            })}
            {!allChecked ? (
              <Button variant="ghost" size="xs" onClick={() => setKinds([])}>
                重置
              </Button>
            ) : null}
          </div>
        }
        secondary={
          <span className="text-xs text-base-content/65">会话时间已锁定，不受全局时间筛选影响</span>
        }
      />

      <ConsolePageContent className="grid gap-6">
        {timeline.isLoading ? <DetailSkeleton /> : null}
        {timeline.error ? (
          <AsyncError
            error={timeline.error}
            title="会话查询失败"
            remediation="时间范围和事件筛选已保留，请稍后重试。"
            onRetry={() => void timeline.refetch()}
          />
        ) : null}
        {summary ? (
          <SessionMetrics
            summary={summary}
            selectedKinds={selectedKinds}
            onToggleKind={(kind) => {
              const onlyThis = selectedKinds.length === 1 && selectedKinds[0] === kind;
              setKinds(onlyThis ? [] : [kind]);
            }}
          />
        ) : null}
        {availability?.sampled ? (
          <AvailabilityNotice title="该会话经过采样">
            时间线只包含已保留事件，事件间隔不代表用户没有操作。
          </AvailabilityNotice>
        ) : null}
        {availability?.expiredLogs ? (
          <AvailabilityNotice title="部分日志已经过期">
            其他行为仍可调查，但日志事件可能不完整。
          </AvailabilityNotice>
        ) : null}
        {summary && !timeline.isLoading && events.length === 0 ? (
          <SessionState title="没有匹配的事件" description="勾选更多事件类型或重置筛选后再试。" />
        ) : null}
        {events.length ? (
          <div className="session-investigation-workspace">
            <section
              className={cn(
                "session-timeline-panel",
                timeline.isPlaceholderData && "opacity-70 transition-opacity",
              )}
              aria-labelledby="session-timeline-title"
            >
              <div className="session-timeline-panel__heading">
                <div>
                  <h2 id="session-timeline-title">统一事件时间线</h2>
                  <p>
                    按页面阶段分组，当前显示 {events.length} 条事件。支持 ↑ / ↓ 方向键切换选中事件。
                  </p>
                </div>
              </div>
              <SessionTimeline
                events={events}
                startedAt={summary?.startedAt ?? events[0]!.timestamp}
                selectedEventId={selected?.eventId}
                onSelect={selectEvent}
              />
              {timeline.hasNextPage ? (
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={timeline.isFetchingNextPage}
                  onClick={() => void timeline.fetchNextPage()}
                >
                  {timeline.isFetchingNextPage ? "加载中…" : "加载更多（每次 100 条）"}
                </Button>
              ) : (
                <p className="session-timeline-end">已加载当前筛选下的全部事件</p>
              )}
            </section>
            <EventInspector
              event={selected}
              startedAt={summary?.startedAt ?? events[0]!.timestamp}
              eventIndex={
                selected ? events.findIndex((item) => item.eventId === selected.eventId) : -1
              }
              totalEvents={events.length}
              onSelectPrev={() => {
                const idx = selected
                  ? events.findIndex((item) => item.eventId === selected.eventId)
                  : -1;
                if (idx > 0) selectEvent(events[idx - 1]!.eventId);
              }}
              onSelectNext={() => {
                const idx = selected
                  ? events.findIndex((item) => item.eventId === selected.eventId)
                  : -1;
                if (idx >= 0 && idx < events.length - 1) selectEvent(events[idx + 1]!.eventId);
              }}
              projectId={projectId!}
              from={from!}
              to={to!}
            />
          </div>
        ) : null}
      </ConsolePageContent>
    </ConsolePage>
  );
}

function SessionMetrics({
  summary,
  selectedKinds,
  onToggleKind,
}: {
  summary: SessionSummary;
  selectedKinds: VisibleKind[];
  onToggleKind: (kind: VisibleKind) => void;
}) {
  const lcpRating = performanceRating(summary.lcp ?? null, "LCP");
  const inpRating = performanceRating(summary.inp ?? null, "INP");
  const clsRating = performanceRating(summary.cls ?? null, "CLS");
  const errorFilterActive = selectedKinds.length === 1 && selectedKinds[0] === "error";
  const apiFilterActive = selectedKinds.length === 1 && selectedKinds[0] === "api";

  return (
    <section className="session-metrics" aria-label="会话指标">
      <div>
        <span>时长</span>
        <strong>{formatDuration(summary.durationSeconds)}</strong>
      </div>
      <div>
        <span>页面</span>
        <strong>{summary.pageViews.toLocaleString()}</strong>
      </div>
      <div>
        <span>事件</span>
        <strong>{summary.events.toLocaleString()}</strong>
      </div>
      <button
        type="button"
        className={cn("session-metrics__action", errorFilterActive && "is-active")}
        disabled={summary.errors === 0 && !errorFilterActive}
        aria-pressed={errorFilterActive}
        onClick={() => onToggleKind("error")}
      >
        <span>错误</span>
        <strong className={summary.errors > 0 ? "text-error" : undefined}>
          {summary.errors.toLocaleString()}
        </strong>
        {summary.errors > 0 ? <small>{errorFilterActive ? "已筛选" : "点击筛选"}</small> : null}
      </button>
      <button
        type="button"
        className={cn("session-metrics__action", apiFilterActive && "is-active")}
        disabled={summary.apiFailures === 0 && !apiFilterActive}
        aria-pressed={apiFilterActive}
        onClick={() => onToggleKind("api")}
      >
        <span>API 失败</span>
        <strong className={summary.apiFailures > 0 ? "text-warning" : undefined}>
          {summary.apiFailures.toLocaleString()}
        </strong>
        {summary.apiFailures > 0 ? (
          <small>{apiFilterActive ? "已筛选" : "点击查看 API"}</small>
        ) : null}
      </button>
      <VitalMetricCell
        label="LCP"
        value={summary.lcp !== undefined ? formatLcpMs(summary.lcp) : "—"}
        rating={lcpRating}
      />
      <VitalMetricCell
        label="INP"
        value={summary.inp !== undefined ? `${Math.round(summary.inp)} ms` : "—"}
        rating={inpRating}
      />
      <VitalMetricCell
        label="CLS"
        value={summary.cls !== undefined ? summary.cls.toFixed(3) : "—"}
        rating={clsRating}
      />
    </section>
  );
}

function VitalMetricCell({
  label,
  value,
  rating,
}: {
  label: string;
  value: string;
  rating: PerformanceRating;
}) {
  const tone =
    rating === "poor" ? "text-error" : rating === "needs-improvement" ? "text-warning" : undefined;
  return (
    <div>
      <span>{label}</span>
      <strong className={tone}>{value}</strong>
      {rating !== "unknown" ? (
        <small className={tone ?? "text-base-content/55"}>{ratingLabel(rating)}</small>
      ) : null}
    </div>
  );
}

function SessionTimeline({
  events,
  startedAt,
  selectedEventId,
  onSelect,
}: {
  events: SessionTimelineEvent[];
  startedAt: string;
  selectedEventId?: string;
  onSelect: (eventId: string) => void;
}) {
  const selectedRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedEventId]);

  const groups = groupEvents(events);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, eventId: string) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const index = events.findIndex((item) => item.eventId === eventId);
    if (index < 0) return;
    const nextIndex =
      event.key === "ArrowDown" ? Math.min(events.length - 1, index + 1) : Math.max(0, index - 1);
    const next = events[nextIndex];
    if (next) {
      onSelect(next.eventId);
      requestAnimationFrame(() => {
        const button = document.querySelector<HTMLButtonElement>(
          `[data-session-event-id="${CSS.escape(next.eventId)}"]`,
        );
        button?.focus();
      });
    }
  };

  return (
    <div className="session-timeline-groups">
      {groups.map((group, groupIndex) => {
        const stageSummary = summarizeStage(group.events);
        return (
          <section key={`${group.route}:${groupIndex}`} className="session-route-stage">
            <header className="session-route-stage__header">
              <span className="session-route-stage__index" aria-hidden="true">
                {groupIndex + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <strong className="truncate font-mono text-sm text-base-content">
                    {group.route}
                  </strong>
                  {stageSummary.pageTitle ? (
                    <span className="hidden truncate text-xs text-base-content/60 sm:inline">
                      {stageSummary.pageTitle}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2 text-xs text-base-content/65">
                {stageSummary.errors > 0 ? (
                  <span className="badge badge-soft badge-xs badge-error">
                    {stageSummary.errors} 错误
                  </span>
                ) : null}
                {stageSummary.apiFailures > 0 ? (
                  <span className="badge badge-soft badge-xs badge-warning">
                    {stageSummary.apiFailures} API 失败
                  </span>
                ) : null}
                {stageSummary.durationSeconds > 0 ? (
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock3Icon className="size-3 opacity-70" aria-hidden="true" />
                    {formatDuration(stageSummary.durationSeconds)}
                  </span>
                ) : null}
                <span className="tabular-nums">{group.events.length} 条</span>
              </div>
            </header>
            <ol className="session-route-stage__list">
              {group.events.map((event, index) => {
                const Icon = eventIcon(event.kind);
                const active = event.eventId === selectedEventId;
                const tone = eventTone(event);
                const compact = event.kind === "web_vital";
                const description = eventDescription(event, group.route);
                const statusBadge = eventStatusBadge(event);
                const previous = index > 0 ? group.events[index - 1] : undefined;
                const gapMs = previous
                  ? new Date(event.timestamp).getTime() - new Date(previous.timestamp).getTime()
                  : 0;
                return (
                  <Fragment key={event.eventId}>
                    {gapMs >= 3000 ? (
                      <li className="session-timeline-gap" aria-hidden="true">
                        <span className="session-timeline-gap__rail" />
                        <span className="session-timeline-gap__pill">停顿 {formatGap(gapMs)}</span>
                      </li>
                    ) : null}
                    <li>
                      <button
                        ref={active ? selectedRef : undefined}
                        type="button"
                        data-session-event-id={event.eventId}
                        data-tone={tone}
                        data-compact={compact || undefined}
                        className={cn(
                          "session-timeline-event",
                          compact && "is-compact",
                          active && "is-selected",
                        )}
                        aria-current={active || undefined}
                        onClick={() => onSelect(event.eventId)}
                        onKeyDown={(keyboardEvent) => handleKeyDown(keyboardEvent, event.eventId)}
                      >
                        <time
                          className="session-timeline-event__time"
                          dateTime={event.timestamp}
                          title={formatDateTime(event.timestamp)}
                        >
                          {relativeTime(startedAt, event.timestamp)}
                        </time>
                        <span
                          className="session-timeline-event__icon"
                          data-kind={event.kind}
                          data-tone={tone}
                        >
                          <Icon />
                        </span>
                        <span className="session-timeline-event__content">
                          <span className="session-timeline-event__title-row">
                            <TimelineEventHeadline event={event} />
                            {statusBadge ? (
                              <span
                                className={cn(
                                  "badge badge-soft badge-xs shrink-0",
                                  statusBadge.className,
                                )}
                              >
                                {statusBadge.label}
                              </span>
                            ) : null}
                            {(event.kind === "api" ||
                              (event.kind === "resource" && event.resourceSuccess !== false)) &&
                            event.durationMs !== undefined ? (
                              <span className="ml-auto shrink-0 font-mono text-xs tabular-nums text-base-content/60">
                                {Math.round(event.durationMs)} ms
                              </span>
                            ) : null}
                          </span>
                          {description ? <small>{description}</small> : null}
                        </span>
                      </button>
                    </li>
                  </Fragment>
                );
              })}
            </ol>
          </section>
        );
      })}
    </div>
  );
}

function TimelineEventHeadline({ event }: { event: SessionTimelineEvent }) {
  if (event.kind === "resource") {
    const parts = resourceURLParts(event.resourceUrl || event.title);
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="badge badge-outline badge-xs shrink-0 gap-1">
          <ResourceTypeIcon type={event.resourceType ?? "other"} className="size-3" />
          {resourceTypeLabel(event.resourceType ?? "other")}
        </span>
        <strong className="truncate font-mono text-[13px]" title={event.resourceUrl || event.title}>
          {parts.name}
        </strong>
        {parts.host ? (
          <span className="hidden truncate font-mono text-xs text-base-content/50 md:inline">
            {parts.host}
          </span>
        ) : null}
      </span>
    );
  }
  if (event.kind === "api") {
    const parsed = splitApiUrl(event.apiUrl || event.title);
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="badge badge-outline badge-xs shrink-0 font-mono">
          {event.apiMethod || "REQ"}
        </span>
        <strong className="truncate font-mono text-[13px]" title={event.apiUrl || event.title}>
          {parsed.path}
        </strong>
        {parsed.host ? (
          <span className="hidden truncate font-mono text-xs text-base-content/50 md:inline">
            {parsed.host}
          </span>
        ) : null}
      </span>
    );
  }
  if (event.kind === "web_vital") {
    return (
      <span className="flex min-w-0 items-baseline gap-1.5 text-[13px]">
        <span className="font-mono font-medium text-base-content/75">
          {event.metricName || event.title}
        </span>
        <span className="font-mono tabular-nums text-base-content">{formatMetric(event)}</span>
      </span>
    );
  }
  if (event.kind === "click") {
    const target = event.attributes.name || event.attributes.role || event.title;
    return <strong className="truncate">点击「{target}」</strong>;
  }
  if (event.kind === "page_view" || event.kind === "navigation") {
    const prefix = event.kind === "navigation" ? "导航至" : "访问";
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="shrink-0 text-xs text-base-content/60">{prefix}</span>
        <strong className="truncate font-mono text-[13px]">
          {event.route || event.title || event.pageUrl}
        </strong>
      </span>
    );
  }
  return <strong className="truncate">{eventLabel(event)}</strong>;
}

function EventInspector({
  event,
  startedAt,
  eventIndex,
  totalEvents,
  onSelectPrev,
  onSelectNext,
  projectId,
  from,
  to,
}: {
  event?: SessionTimelineEvent;
  startedAt: string;
  eventIndex: number;
  totalEvents: number;
  onSelectPrev: () => void;
  onSelectNext: () => void;
  projectId: string;
  from: Date;
  to: Date;
}) {
  if (!event) return null;
  const fields = inspectorFields(event);
  const statusBadge = eventStatusBadge(event);
  const metaFields = inspectorMetaFields(event);
  const titleText =
    event.kind === "resource"
      ? resourceTitle(event)
      : event.kind === "api"
        ? splitApiUrl(event.apiUrl || event.title).path
        : event.kind === "click"
          ? `点击「${event.attributes.name || event.attributes.role || event.title}」`
          : eventLabel(event);

  const apiHref =
    event.kind === "api" && event.apiUrl
      ? buildApiExploreHref(projectId, event, from, to)
      : undefined;
  const logHref =
    event.kind === "log" ? buildLogExploreHref(projectId, event.eventId, from, to) : undefined;
  const resourceHref =
    event.kind === "resource" && event.resourceUrl
      ? buildResourceExploreHref(projectId, event, from, to)
      : undefined;

  return (
    <aside className="session-event-inspector" aria-label="事件检查器">
      <Card className="session-inspector-card">
        <CardHeader className="shrink-0 border-b">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <Badge variant="outline">{eventKindLabel(event.kind)}</Badge>
              {event.kind === "api" && event.apiMethod ? (
                <Badge variant="outline" className="font-mono">
                  {event.apiMethod}
                </Badge>
              ) : null}
              {statusBadge ? (
                <span className={cn("badge badge-soft badge-sm", statusBadge.className)}>
                  {statusBadge.label}
                </span>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {totalEvents > 1 && eventIndex >= 0 ? (
                <span className="mr-1 font-mono text-xs tabular-nums text-base-content/55">
                  {eventIndex + 1}/{totalEvents}
                </span>
              ) : null}
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={eventIndex <= 0}
                onClick={onSelectPrev}
                aria-label="上一条事件"
              >
                <ChevronUpIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={eventIndex < 0 || eventIndex >= totalEvents - 1}
                onClick={onSelectNext}
                aria-label="下一条事件"
              >
                <ChevronDownIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => void copyText(event.eventId, "已复制事件 ID")}
                aria-label="复制事件 ID"
                title="复制事件 ID"
              >
                <CopyIcon />
              </Button>
            </div>
          </div>
          <CardTitle className="mt-2.5 break-words font-mono text-[15px] leading-snug">
            {titleText}
          </CardTitle>
        </CardHeader>

        <CardContent className="session-inspector-body grid gap-5 pt-4">
          <EventHighlight event={event} />

          <dl className="session-inspector-fields">
            <InspectorField
              label="发生时间"
              value={`${relativeTime(startedAt, event.timestamp)} · ${formatDateTime(event.timestamp)}`}
            />
            {event.route || event.pageUrl ? (
              <InspectorField label="路由" value={event.route || event.pageUrl || ""} />
            ) : null}
            {fields.map((field) => (
              <InspectorField
                key={field.label}
                label={field.label}
                value={field.value}
                mono={field.mono}
                copyLabel={field.copyLabel}
              />
            ))}
          </dl>

          {Object.keys(event.attributes).length ? (
            <StructuredData title="属性" data={event.attributes} />
          ) : null}
          {Object.keys(event.measurements ?? {}).length ? (
            <StructuredData title="测量值" data={event.measurements ?? {}} />
          ) : null}

          {metaFields.length ? (
            <details className="collapse collapse-arrow rounded-box border border-base-300 bg-base-200/40">
              <summary className="collapse-title min-h-0 px-3.5 py-2.5 text-xs font-medium text-base-content/70">
                元信息
              </summary>
              <div className="collapse-content px-3.5 pb-3 pt-0">
                <dl className="session-inspector-fields">
                  {metaFields.map((field) => (
                    <InspectorField
                      key={field.label}
                      label={field.label}
                      value={field.value}
                      mono={field.mono}
                      copyLabel={field.copyLabel}
                    />
                  ))}
                </dl>
              </div>
            </details>
          ) : null}

          {event.kind === "error" && event.fingerprint ? (
            <Button asChild variant="outline" className="w-full">
              <a
                href={`/projects/${encodeURIComponent(projectId)}/issues/${encodeURIComponent(event.fingerprint)}?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}&event=${encodeURIComponent(event.eventId)}`}
              >
                查看 Issue 与源码
                <ExternalLinkIcon data-icon="inline-end" />
              </a>
            </Button>
          ) : null}
          {apiHref ? (
            <Button asChild variant="outline" className="w-full">
              <a href={apiHref}>
                在 API 分析中查看
                <ExternalLinkIcon data-icon="inline-end" />
              </a>
            </Button>
          ) : null}
          {logHref ? (
            <Button asChild variant="outline" className="w-full">
              <a href={logHref}>
                在日志中查看
                <ExternalLinkIcon data-icon="inline-end" />
              </a>
            </Button>
          ) : null}
          {resourceHref ? (
            <Button asChild variant="outline" className="w-full">
              <a href={resourceHref}>
                在静态资源中查看
                <ExternalLinkIcon data-icon="inline-end" />
              </a>
            </Button>
          ) : null}
        </CardContent>
      </Card>
    </aside>
  );
}

function EventHighlight({ event }: { event: SessionTimelineEvent }) {
  if (event.kind === "resource") {
    const failed = event.resourceSuccess === false;
    return (
      <div className="grid gap-2">
        <div className="session-inspector-kpis">
          <div>
            <span>状态</span>
            <strong className={failed ? "text-error" : undefined}>
              {event.resourceStatus || (failed ? "失败" : "—")}
            </strong>
          </div>
          <div>
            <span>耗时</span>
            <strong>
              {failed || event.durationMs === undefined
                ? "—"
                : `${Math.round(event.durationMs)} ms`}
            </strong>
          </div>
          <div>
            <span>传输大小</span>
            <strong>
              {event.resourceCacheHit
                ? "缓存"
                : event.transferSize
                  ? formatResourceBytes(event.transferSize)
                  : "—"}
            </strong>
          </div>
        </div>
        {failed ? (
          <div className="alert alert-soft alert-error py-2 text-xs">
            <span>
              资源加载失败{event.resourceStatus ? `（HTTP ${event.resourceStatus}）` : ""}
            </span>
          </div>
        ) : null}
      </div>
    );
  }
  if (event.kind === "api") {
    const statusTone =
      event.apiFailure || (event.apiStatus ?? 0) >= 500
        ? "text-error"
        : (event.apiStatus ?? 0) >= 400
          ? "text-warning"
          : (event.apiStatus ?? 0) >= 200
            ? "text-success"
            : undefined;
    return (
      <div className="grid gap-2">
        <div className="session-inspector-kpis">
          <div>
            <span>状态</span>
            <strong className={statusTone}>{event.apiStatus || "—"}</strong>
          </div>
          <div>
            <span>耗时</span>
            <strong>
              {event.durationMs !== undefined ? `${Math.round(event.durationMs)} ms` : "—"}
            </strong>
          </div>
          <div>
            <span>传输大小</span>
            <strong>
              {event.transferSize !== undefined ? formatBytes(event.transferSize) : "—"}
            </strong>
          </div>
        </div>
        {event.apiFailure ? (
          <div className="alert alert-soft alert-error py-2 text-xs">
            <span>失败原因：{event.apiFailure}</span>
          </div>
        ) : null}
      </div>
    );
  }

  if (event.kind === "error") {
    return (
      <div className="rounded-box border border-error/25 bg-error/8 p-3 text-sm">
        <div className="font-mono text-xs font-semibold text-error">
          {event.errorType || "Error"}
          {event.handled !== undefined ? ` · ${event.handled ? "已捕获" : "未捕获"}` : ""}
          {repeatLabel(event.repeatCount) ? ` · ${repeatLabel(event.repeatCount)}` : ""}
        </div>
        <p className="mt-1 break-words font-mono text-xs leading-relaxed text-base-content">
          {event.errorMessage || "无错误消息"}
        </p>
      </div>
    );
  }

  if (event.kind === "web_vital") {
    const metricName = event.metricName as PerformanceMetricName | undefined;
    const threshold = metricName ? performanceThresholds[metricName] : undefined;
    const rating = (event.metricRating ?? "unknown") as PerformanceRating;
    const tone =
      rating === "poor"
        ? "text-error"
        : rating === "needs-improvement"
          ? "text-warning"
          : rating === "good"
            ? "text-success"
            : undefined;
    const unit = metricName === "CLS" ? "" : " ms";
    return (
      <div className="rounded-box border border-base-300 bg-base-200/50 p-3">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-xs text-base-content/70">
            {event.metricName || "Web Vital"}
          </span>
          <strong className={cn("font-mono text-xl tabular-nums", tone)}>
            {formatMetric(event)}
          </strong>
        </div>
        {threshold ? (
          <p className="mt-1.5 text-xs text-base-content/60">
            良好 ≤ {threshold.good}
            {unit} · 较差 &gt; {threshold.poor}
            {unit}
          </p>
        ) : null}
      </div>
    );
  }

  if (event.kind === "click" && event.attributes.selector) {
    return (
      <div className="rounded-box border border-base-300 bg-base-200/50 p-3">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-xs text-base-content/65">元素选择器</span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => void copyText(event.attributes.selector!, "已复制选择器")}
          >
            <CopyIcon data-icon="inline-start" />
            复制
          </Button>
        </div>
        <code className="block break-all font-mono text-xs leading-relaxed text-base-content">
          {event.attributes.selector}
        </code>
      </div>
    );
  }

  if (event.kind === "log" && event.logMessage) {
    return (
      <div className="rounded-box border border-base-300 bg-base-200/50 p-3">
        <div className="mb-1 text-xs text-base-content/65">日志正文</div>
        <p className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-base-content">
          {event.logMessage}
        </p>
      </div>
    );
  }

  return null;
}

function SessionState({ title, description }: { title: string; description: string }) {
  return (
    <Empty className="min-h-80 border border-base-300">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <AlertCircleIcon />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function AvailabilityNotice({ title, children }: { title: string; children: string }) {
  return (
    <Alert variant="warning">
      <AlertCircleIcon />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

function InspectorField({
  label,
  value,
  mono = false,
  copyLabel,
}: {
  label: string;
  value: string;
  mono?: boolean;
  copyLabel?: string;
}) {
  return (
    <div className="group">
      <dt>{label}</dt>
      <dd className={cn("flex items-start justify-between gap-2", mono && "font-mono text-xs")}>
        <span className="min-w-0 break-all">{value}</span>
        {copyLabel ? (
          <button
            type="button"
            className="mt-0.5 shrink-0 text-base-content/40 opacity-0 transition-opacity hover:text-base-content focus-visible:opacity-100 group-hover:opacity-100"
            aria-label={`复制${copyLabel}`}
            title={`复制${copyLabel}`}
            onClick={() => void copyText(value, `已复制${copyLabel}`)}
          >
            <CopyIcon className="size-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </dd>
    </div>
  );
}

function StructuredData({ title, data }: { title: string; data: Record<string, string | number> }) {
  const entries = Object.entries(data);
  return (
    <section className="session-structured-data">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="!m-0">{title}</h3>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => void copyText(JSON.stringify(data, null, 2), `已复制${title} JSON`)}
        >
          <CopyIcon data-icon="inline-start" />
          复制 JSON
        </Button>
      </div>
      <dl className="session-structured-kv">
        {entries.map(([key, value]) => (
          <div key={key}>
            <dt title={key}>{key}</dt>
            <dd>{String(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function DetailSkeleton() {
  return (
    <div className="grid gap-4">
      <Skeleton className="h-24" />
      <Skeleton className="h-[480px]" />
    </div>
  );
}

function summarizeStage(events: SessionTimelineEvent[]) {
  let errors = 0;
  let apiFailures = 0;
  let pageTitle: string | undefined;
  for (const event of events) {
    if (event.kind === "error") errors += 1;
    if (event.kind === "api" && (Boolean(event.apiFailure) || (event.apiStatus ?? 0) >= 400)) {
      apiFailures += 1;
    }
    if (!pageTitle && (event.kind === "page_view" || event.kind === "navigation")) {
      pageTitle = event.pageTitle;
    }
  }
  const first = events[0] ? new Date(events[0].timestamp).getTime() : 0;
  const last = events.at(-1) ? new Date(events.at(-1)!.timestamp).getTime() : 0;
  const durationSeconds = first && last ? Math.max(0, Math.round((last - first) / 1000)) : 0;
  return { errors, apiFailures, pageTitle, durationSeconds };
}

function splitApiUrl(raw: string): { path: string; host?: string } {
  try {
    const parsed = new URL(raw);
    return { path: `${parsed.pathname}${parsed.search}`, host: parsed.host };
  } catch {
    return { path: raw };
  }
}

function formatGap(milliseconds: number) {
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem ? `${minutes} 分 ${rem} 秒` : `${minutes} 分钟`;
}

function buildOtherSessionsHref(projectId: string, summary: SessionSummary) {
  const query = summary.userId
    ? formatTerm({ field: "user.id", negated: false, operator: "eq", values: [summary.userId] })
    : summary.visitorId
      ? formatTerm({
          field: "anonymous_user_id",
          negated: false,
          operator: "eq",
          values: [summary.visitorId],
        })
      : formatTerm({
          field: "session_id",
          negated: false,
          operator: "eq",
          values: [summary.sessionId],
        });
  return `/projects/${encodeURIComponent(projectId)}/sessions?q=${encodeURIComponent(query)}`;
}

function countByVisibleKind(events: SessionTimelineEvent[]): Record<VisibleKind, number> {
  const counts: Record<VisibleKind, number> = {
    page: 0,
    click: 0,
    custom: 0,
    error: 0,
    api: 0,
    resource: 0,
    log: 0,
    performance: 0,
  };
  for (const event of events) {
    if (event.kind === "page_view" || event.kind === "navigation") counts.page += 1;
    // Resource loads count with performance until they get a filter of their own.
    else if (event.kind === "web_vital") counts.performance += 1;
    else counts[event.kind] += 1;
  }
  return counts;
}

function eventTone(
  event: SessionTimelineEvent,
): "error" | "warning" | "info" | "primary" | "secondary" | "neutral" {
  if (event.kind === "error") return "error";
  if (event.kind === "resource") return event.resourceSuccess === false ? "error" : "neutral";
  if (event.kind === "api") {
    if (event.apiFailure || (event.apiStatus ?? 0) >= 500) return "error";
    if ((event.apiStatus ?? 0) >= 400) return "warning";
    return "neutral";
  }
  if (event.kind === "log") {
    if (event.logLevel === "error" || event.logLevel === "fatal") return "error";
    if (event.logLevel === "warn") return "warning";
    return "neutral";
  }
  if (event.kind === "web_vital") {
    if (event.metricRating === "poor") return "error";
    if (event.metricRating === "needs-improvement") return "warning";
    return "neutral";
  }
  if (event.kind === "page_view" || event.kind === "navigation") return "info";
  if (event.kind === "click") return "primary";
  if (event.kind === "custom") return "secondary";
  return "neutral";
}

function eventStatusBadge(
  event: SessionTimelineEvent,
): { label: string; className: string } | undefined {
  if (event.kind === "error") {
    return {
      label: event.handled === false ? "未捕获错误" : "错误",
      className: "badge-error",
    };
  }
  if (event.kind === "resource") {
    if (event.resourceSuccess === false) {
      return {
        label: event.resourceStatus ? String(event.resourceStatus) : "加载失败",
        className: "badge-error",
      };
    }
    if (event.resourceCacheHit) return { label: "缓存", className: "badge-ghost" };
    return undefined;
  }
  if (event.kind === "api") {
    if (event.apiFailure) return { label: event.apiFailure, className: "badge-error" };
    if (event.apiStatus && event.apiStatus >= 500) {
      return { label: String(event.apiStatus), className: "badge-error" };
    }
    if (event.apiStatus && event.apiStatus >= 400) {
      return { label: String(event.apiStatus), className: "badge-warning" };
    }
    if (event.apiStatus && event.apiStatus >= 200) {
      return { label: String(event.apiStatus), className: "badge-success" };
    }
  }
  if (event.kind === "log") {
    if (event.logLevel === "error" || event.logLevel === "fatal") {
      return { label: event.logLevel.toUpperCase(), className: "badge-error" };
    }
    if (event.logLevel === "warn") {
      return { label: "WARN", className: "badge-warning" };
    }
  }
  if (event.kind === "web_vital" && event.metricRating) {
    const rating = event.metricRating as PerformanceRating;
    if (rating === "good" || rating === "needs-improvement" || rating === "poor") {
      return { label: ratingLabel(rating), className: ratingBadge[rating] };
    }
  }
  return undefined;
}

function parseDate(value: string | null) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function parseKinds(value: string | null): VisibleKind[] {
  if (!value) return [];
  return value
    .split(",")
    .filter((kind): kind is VisibleKind => visibleKinds.includes(kind as VisibleKind));
}

function setKinds(kinds: VisibleKind[]) {
  updateSessionDetailSearch(
    { types: kinds.length ? kinds.join(",") : undefined, event: undefined },
    "push",
  );
}

function selectEvent(eventId: string) {
  updateSessionDetailSearch({ event: eventId }, "replace");
}

function toAPIKinds(kinds: VisibleKind[]): SessionEventKind[] | undefined {
  if (!kinds.length) return undefined;
  const result = new Set<SessionEventKind>();
  for (const kind of kinds) {
    if (kind === "page") {
      result.add("page_view");
      result.add("navigation");
    } else if (kind === "performance") result.add("web_vital");
    else result.add(kind);
  }
  return [...result];
}

function groupEvents(events: SessionTimelineEvent[]) {
  const groups: { route: string; events: SessionTimelineEvent[] }[] = [];
  for (const event of events) {
    const route = event.route || event.pageUrl || groups.at(-1)?.route || "未识别页面";
    const last = groups.at(-1);
    if (!last || last.route !== route || event.kind === "navigation")
      groups.push({ route, events: [event] });
    else last.events.push(event);
  }
  return groups;
}

function eventIcon(kind: SessionEventKind) {
  if (kind === "error") return AlertCircleIcon;
  if (kind === "api") return ServerIcon;
  if (kind === "resource") return FileCode2Icon;
  if (kind === "click") return MousePointerClickIcon;
  if (kind === "custom") return BracesIcon;
  if (kind === "web_vital") return GaugeIcon;
  if (kind === "log") return ScrollTextIcon;
  if (kind === "navigation") return ArrowRightIcon;
  return FileTextIcon;
}

function visibleKindIcon(kind: VisibleKind) {
  if (kind === "page") return PanelsTopLeftIcon;
  if (kind === "log") return ScrollTextIcon;
  if (kind === "performance") return GaugeIcon;
  return eventIcon(kind);
}

function eventKindLabel(kind: SessionEventKind) {
  return (
    {
      page_view: "页面访问",
      navigation: "页面导航",
      click: "点击",
      custom: "自定义事件",
      error: "错误",
      api: "API",
      log: "日志",
      web_vital: "性能",
      resource: "静态资源",
    } as const
  )[kind];
}

function eventLabel(event: SessionTimelineEvent) {
  if (event.kind === "resource") return resourceTitle(event);
  if (event.kind === "api") return `${event.apiMethod || "请求"} ${event.apiUrl || event.title}`;
  if (event.kind === "log")
    return `${event.logLevel?.toUpperCase() || "LOG"} · ${event.logMessage || event.title}`;
  if (event.kind === "web_vital")
    return `${event.metricName || event.title} ${formatMetric(event)}`;
  return event.title || eventKindLabel(event.kind);
}

function eventDescription(event: SessionTimelineEvent, groupRoute: string) {
  if (event.kind === "error") return event.errorMessage || "前端错误";
  if (event.kind === "resource") {
    const parts = resourceURLParts(event.resourceUrl || event.title);
    const size = event.resourceCacheHit
      ? "缓存命中"
      : event.transferSize
        ? formatResourceBytes(event.transferSize)
        : "";
    return [parts.host, size].filter(Boolean).join(" · ");
  }
  if (event.kind === "api") {
    return event.apiFailure || "";
  }
  if (event.kind === "click") {
    return event.attributes.selector || "";
  }
  if (event.kind === "page_view" || event.kind === "navigation") {
    const parts = [event.pageTitle, event.navigationType].filter(Boolean);
    return parts.join(" · ");
  }
  if (event.kind === "web_vital") {
    return "";
  }
  if (event.kind === "custom") {
    const summary = Object.entries(event.attributes)
      .filter(([key]) => !key.startsWith("tag.devdata."))
      .slice(0, 2)
      .map(([key, value]) => `${key}=${value}`)
      .join(" · ");
    if (summary) return summary;
  }
  const route = event.route || event.pageUrl || "";
  return route && route !== groupRoute ? route : "";
}

type InspectorFieldItem = {
  label: string;
  value: string;
  mono?: boolean;
  copyLabel?: string;
};

function inspectorFields(event: SessionTimelineEvent): InspectorFieldItem[] {
  const items: Array<InspectorFieldItem | undefined> = [];
  if (event.kind === "error") {
    items.push(
      event.fingerprint
        ? { label: "指纹", value: event.fingerprint, mono: true, copyLabel: "错误指纹" }
        : undefined,
      event.errorMechanism ? { label: "捕获机制", value: event.errorMechanism } : undefined,
      repeatLabel(event.repeatCount)
        ? { label: "重复次数", value: repeatLabel(event.repeatCount)! }
        : undefined,
    );
  } else if (event.kind === "resource") {
    items.push(
      event.resourceUrl
        ? { label: "完整地址", value: event.resourceUrl, mono: true, copyLabel: "资源地址" }
        : undefined,
      { label: "资源类型", value: resourceTypeLabel(event.resourceType ?? "other") },
      {
        label: "加载结果",
        value:
          event.resourceSuccess === false
            ? `失败${event.resourceStatus ? ` · HTTP ${event.resourceStatus}` : ""}`
            : event.resourceCacheHit
              ? "成功 · 缓存命中"
              : `成功${event.resourceStatus ? ` · HTTP ${event.resourceStatus}` : ""}`,
      },
    );
  } else if (event.kind === "api") {
    items.push(
      event.apiUrl
        ? { label: "完整地址", value: event.apiUrl, mono: true, copyLabel: "请求地址" }
        : undefined,
      event.traceId
        ? { label: "链路 ID", value: event.traceId, mono: true, copyLabel: "链路 ID" }
        : undefined,
      event.spanId
        ? { label: "Span ID", value: event.spanId, mono: true, copyLabel: "Span ID" }
        : undefined,
    );
  } else if (event.kind === "log") {
    items.push(
      event.logLevel ? { label: "级别", value: event.logLevel.toUpperCase() } : undefined,
      event.logger ? { label: "日志来源", value: event.logger, mono: true } : undefined,
      event.traceId
        ? { label: "链路 ID", value: event.traceId, mono: true, copyLabel: "链路 ID" }
        : undefined,
    );
  } else if (event.kind === "web_vital") {
    items.push(
      event.metricDelta !== undefined
        ? { label: "变化量", value: String(event.metricDelta), mono: true }
        : undefined,
    );
  } else if (event.kind === "custom" || event.kind === "click") {
    items.push(
      event.title ? { label: "事件名", value: event.title, mono: true } : undefined,
      event.pageTitle ? { label: "页面标题", value: event.pageTitle } : undefined,
      event.pageUrl
        ? { label: "页面 URL", value: event.pageUrl, mono: true, copyLabel: "页面 URL" }
        : undefined,
    );
  } else {
    items.push(
      event.pageTitle ? { label: "页面标题", value: event.pageTitle } : undefined,
      event.navigationType ? { label: "导航类型", value: event.navigationType } : undefined,
      event.pageUrl
        ? { label: "页面 URL", value: event.pageUrl, mono: true, copyLabel: "页面 URL" }
        : undefined,
    );
  }
  return items.filter((item): item is InspectorFieldItem => Boolean(item));
}

function inspectorMetaFields(event: SessionTimelineEvent): InspectorFieldItem[] {
  const items: Array<InspectorFieldItem | undefined> = [
    { label: "事件 ID", value: event.eventId, mono: true, copyLabel: "事件 ID" },
    event.receivedAt ? { label: "接收时间", value: formatDateTime(event.receivedAt) } : undefined,
    event.environment ? { label: "环境", value: event.environment } : undefined,
    event.release ? { label: "版本", value: event.release, mono: true } : undefined,
    event.sampleRate !== undefined
      ? { label: "采样率", value: `${Math.round(event.sampleRate * 100)}%` }
      : undefined,
  ];
  return items.filter((item): item is InspectorFieldItem => Boolean(item));
}

function buildResourceExploreHref(
  projectId: string,
  event: SessionTimelineEvent,
  from: Date,
  to: Date,
) {
  const parameters = new URLSearchParams({
    from: from.toISOString(),
    to: to.toISOString(),
    url: event.resourceUrl ?? "",
    selectedType: event.resourceType ?? "other",
    sample: event.resourceSuccess === false ? "failed" : "slow",
  });
  return `/projects/${encodeURIComponent(projectId)}/resources?${parameters}`;
}

function buildApiExploreHref(projectId: string, event: SessionTimelineEvent, from: Date, to: Date) {
  const parsed = splitApiUrl(event.apiUrl || "");
  const terms = [
    event.apiMethod
      ? formatTerm({ field: "method", negated: false, operator: "eq", values: [event.apiMethod] })
      : undefined,
    parsed.path
      ? formatTerm({
          field: "endpoint",
          negated: false,
          operator: "contains",
          values: [parsed.path],
        })
      : undefined,
  ].filter(Boolean);
  const params = new URLSearchParams({
    from: from.toISOString(),
    to: to.toISOString(),
  });
  if (terms.length) params.set("q", terms.join(" "));
  return `/projects/${encodeURIComponent(projectId)}/apis?${params}`;
}

function buildLogExploreHref(projectId: string, eventId: string, from: Date, to: Date) {
  const params = new URLSearchParams({
    from: from.toISOString(),
    to: to.toISOString(),
    q: formatTerm({ field: "event_id", negated: false, operator: "eq", values: [eventId] }),
  });
  return `/projects/${encodeURIComponent(projectId)}/logs?${params}`;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatMetric(event: SessionTimelineEvent) {
  const value = event.metricValue ?? 0;
  return event.metricName === "CLS" ? value.toFixed(3) : `${Math.round(value)} ms`;
}

function formatLcpMs(milliseconds: number) {
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  return `${(milliseconds / 1000).toFixed(2)} s`;
}

function relativeTime(start: string, value: string) {
  const milliseconds = Math.max(0, new Date(value).getTime() - new Date(start).getTime());
  const minutes = Math.floor(milliseconds / 60_000);
  const seconds = Math.floor((milliseconds % 60_000) / 1_000);
  return `+${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatDuration(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

async function copyText(value: string, message: string) {
  try {
    await writeClipboardText(value);
    toast.success(message);
  } catch {
    toast.error("复制失败，请手动复制");
  }
}
