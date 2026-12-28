import { tr } from "@/i18n/sessions";
import { formatLocale } from "@/i18n";
import { keepPreviousData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import {
  AlertCircleIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  Clock3Icon,
  CopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  LockKeyholeIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  GaugeIcon,
  LinkIcon,
  PanelsTopLeftIcon,
  ScrollTextIcon,
  UserRoundSearchIcon,
} from "lucide-react";
import { Fragment, useState, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { AsyncError } from "@/components/ui/AsyncState";
import {
  ConsoleLink,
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
import { resourceTypeLabel, formatResourceBytes } from "@/lib/api/resources";
import { isTimelineAnomaly } from "./timelineAnomaly";
import { localizeTimelineEvent } from "./timelineTitle";
import { resourceTitle } from "./resourceEvent";
import { TimelineEventContent, TimelineGap } from "./TimelineEvent";
import {
  eventDescription,
  eventIcons,
  eventKindLabel,
  eventLabel,
  eventStatusBadge,
  eventTone,
  formatDateTime,
  formatMetric,
  relativeTime,
  splitApiUrl,
} from "./timelinePresentation";
import { cn } from "@/lib/utils";
import {
  performanceRating,
  performanceThresholds,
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
import { SessionReplayPanel } from "./replay/SessionReplayPanel";
import type { ReplayTimelineMarker } from "./replay/ReplayPlayerCore";
import { findNearestTimelineEventId } from "./replay/replaySync";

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
  page: tr("页面与导航"),
  click: tr("点击"),
  custom: tr("自定义"),
  error: tr("错误"),
  api: "API",
  resource: tr("资源"),
  log: tr("日志"),
  performance: tr("性能"),
};

export function SessionDetailPage() {
  const { projectId, sessionId } = useParams({ strict: false }) as {
    projectId?: string;
    sessionId?: string;
  };
  const navigate = useNavigate();
  const search = useSyncExternalStore(
    subscribeSessionLocation,
    () => window.location.search,
    () => "",
  );
  const parameters = useMemo(() => new URLSearchParams(search), [search]);
  const from = parseDate(parameters.get("from"));
  const to = parseDate(parameters.get("to"));
  const selectedEventId = parameters.get("event") ?? undefined;
  const openReplayRequested = parameters.get("replay") === "1";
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
    () => timeline.data?.pages.flatMap((page) => page.events.map(localizeTimelineEvent)) ?? [],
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

  const baseline = selectedKinds.length
    ? unfilteredPages
    : timeline.isPlaceholderData
      ? undefined
      : timeline.data;
  const lastPage = baseline?.pages.at(-1);
  const complete = lastPage && !lastPage.nextCursor && !lastPage.truncated;
  const availableKinds = visibleKinds.filter((kind) => !complete || kindCounts[kind] > 0);
  const checkedKinds: VisibleKind[] = selectedKinds.length
    ? selectedKinds.filter((kind) => availableKinds.includes(kind))
    : availableKinds;
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [replaySeek, setReplaySeek] = useState<{ epochMs: number; nonce: number }>({
    epochMs: 0,
    nonce: 0,
  });
  const [replayActiveEventId, setReplayActiveEventId] = useState<string | undefined>(undefined);
  const anomalies = useMemo(
    () => events.flatMap((event, index) => (isTimelineAnomaly(event) ? [index] : [])),
    [events],
  );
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
    if (next.length === 0 || next.length === availableKinds.length) {
      setKinds([]);
    } else {
      setKinds(visibleKinds.filter((item) => next.includes(item)));
    }
  };

  const selected = events.find((event) => event.eventId === selectedEventId) ?? events[0];
  const selectedIndex = selected ? events.indexOf(selected) : -1;
  const previousAnomaly = anomalies.filter((index) => index < selectedIndex).at(-1);
  const nextAnomaly = anomalies.find((index) => index > selectedIndex);
  const availability = timeline.data?.pages[0]?.availability;
  const replayMarkers = useMemo<ReplayTimelineMarker[]>(() => {
    const result: ReplayTimelineMarker[] = [];
    for (const item of events) {
      const ts = Date.parse(item.timestamp);
      if (!Number.isFinite(ts)) continue;
      if (item.kind === "error") {
        result.push({
          timestampMs: ts,
          kind: "error",
          label: item.errorMessage || item.title,
        });
      } else if (
        item.kind === "api" &&
        (Boolean(item.apiFailure) || item.apiStatus === 0 || (item.apiStatus ?? 0) >= 400)
      ) {
        result.push({
          timestampMs: ts,
          kind: "api_failure",
          label: item.title,
        });
      }
    }
    return result;
  }, [events]);
  const initialReplaySeekEpochMs = useMemo(() => {
    if (!selectedEventId || !selected) return null;
    const ts = Date.parse(selected.timestamp);
    if (!Number.isFinite(ts)) return null;
    // Pre-roll 3 seconds before an error when arriving from an Issue link.
    return openReplayRequested ? ts - 3_000 : ts;
  }, [openReplayRequested, selected, selectedEventId]);
  const timelineContainerRef = useRef<HTMLElement | null>(null);
  const handleSelectEvent = (eventId: string) => {
    selectEvent(eventId);
    const target = events.find((item) => item.eventId === eventId);
    if (target) {
      const ts = Date.parse(target.timestamp);
      if (Number.isFinite(ts)) {
        setReplaySeek((prev) => ({ epochMs: ts, nonce: prev.nonce + 1 }));
      }
    }
  };
  const handleReplayTimeUpdate = (epochMs: number) => {
    const matched = findNearestTimelineEventId(events, epochMs);
    if (matched) setReplayActiveEventId(matched);
  };
  useEffect(() => {
    if (!replayActiveEventId || !timelineContainerRef.current) return;
    const activeRow = timelineContainerRef.current.querySelector<HTMLElement>(
      '[aria-current="true"], [data-selected="true"]',
    );
    activeRow?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [replayActiveEventId]);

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
          title={tr("会话时间范围无效")}
          description={tr(
            "该详情链接缺少准确的会话起止时间，或范围超过 24 小时。请从会话列表重新打开。",
          )}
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
            title={status === 403 ? tr("没有权限查看该会话") : tr("会话不存在或数据已过期")}
            description={
              status === 403
                ? tr("当前账户无法访问这个项目。")
                : tr("会话可能已被清理、链接范围不正确，或从未成功上报。")
            }
          />
        </ConsolePage>
      );
    }
  }

  const routeSummary = summary
    ? summary.exitRoute && summary.exitRoute !== summary.entryRoute
      ? `${summary.entryRoute || tr("未知入口")} → ${summary.exitRoute}`
      : summary.entryRoute || tr("未知入口")
    : undefined;

  const otherSessionsHref = summary ? buildOtherSessionsHref(projectId!, summary) : undefined;
  const totalCount = Object.values(kindCounts).reduce((sum, count) => sum + count, 0);

  return (
    <ConsolePage width="fluid" className="session-detail-page [--page-gap:1rem]">
      <ConsolePageHeader
        className="[&>div]:flex-row [&>div]:justify-between"
        title={tr("会话详情")}
        description={
          summary ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
              {otherSessionsHref && (summary.userId || summary.visitorId) ? (
                <ConsoleLink
                  href={otherSessionsHref}
                  className="text-base-content underline decoration-base-content/30 underline-offset-4 transition-colors hover:text-primary hover:decoration-primary"
                  title={tr("查看该用户的其他会话")}
                >
                  {summary.userId
                    ? tr("用户 {0}", summary.userId)
                    : tr("访客 {0}", summary.visitorId)}
                </ConsoleLink>
              ) : (
                <span>
                  {summary.userId
                    ? tr("用户 {0}", summary.userId)
                    : tr("访客 {0}", summary.visitorId || tr("未采集"))}
                </span>
              )}
              <span className="text-base-content/40" aria-hidden="true">
                ·
              </span>
              <span className="break-all font-mono text-base-content">{routeSummary}</span>
              <span className="text-base-content/40" aria-hidden="true">
                ·
              </span>
              <span
                className="inline-flex items-center gap-1.5"
                title={tr("会话时间已锁定，不受全局时间筛选影响")}
              >
                <LockKeyholeIcon className="size-3.5 shrink-0" aria-hidden="true" />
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
            tr("按页面阶段调查一次连续访问中的行为、错误、请求和性能信号。")
          )
        }
        breadcrumbs={[
          {
            label: tr("会话"),
            href: backHref,
            onNavigate: () => void navigate({ href: backHref }),
          },
          { label: tr("会话详情") },
        ]}
        actions={
          summary ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label={tr("更多操作")}>
                  <EllipsisIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => void copyText(summary.sessionId, tr("已复制会话 ID"))}
                >
                  <CopyIcon />
                  {tr("复制会话 ID")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => void copyText(window.location.href, tr("已复制分享链接"))}
                >
                  <LinkIcon />
                  {tr("复制分享链接")}
                </DropdownMenuItem>
                {otherSessionsHref ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem asChild>
                      <ConsoleLink href={otherSessionsHref}>
                        <UserRoundSearchIcon />
                        {tr("查看其他会话")}
                      </ConsoleLink>
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />

      <ConsolePageContent className="grid min-w-0 grid-cols-1 gap-4">
        {timeline.isLoading ? <DetailSkeleton /> : null}
        {timeline.error ? (
          <AsyncError
            error={timeline.error}
            title={tr("会话查询失败")}
            remediation={tr("时间范围和事件筛选已保留，请稍后重试。")}
            onRetry={() => void timeline.refetch()}
          />
        ) : null}
        {summary ? (
          <div className="min-w-0 rounded-box border border-base-300 bg-base-100">
            <SessionMetrics
              summary={summary}
              selectedKinds={selectedKinds}
              onToggleKind={(kind) => {
                const onlyThis = selectedKinds.length === 1 && selectedKinds[0] === kind;
                setKinds(onlyThis ? [] : [kind]);
              }}
            />
            <div
              className="session-kind-filters"
              role="group"
              aria-label={tr("筛选时间线事件类型")}
            >
              <label
                className={cn("session-kind-check", allChecked && "is-checked")}
                title={tr("切换全部事件类型")}
              >
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  className="checkbox checkbox-xs checkbox-primary rounded-sm"
                  checked={allChecked}
                  onChange={() => setKinds([])}
                />
                <span>{tr("全部")}</span>
                {totalCount > 0 && baseline ? (
                  <span className="session-kind-check__count">
                    {totalCount}
                    {!complete ? "+" : ""}
                  </span>
                ) : null}
              </label>
              <span className="session-kind-divider" aria-hidden="true" />
              {availableKinds.map((kind) => {
                const Icon = visibleKindIcon(kind);
                const checked = checkedKinds.includes(kind);
                const count = Math.max(kindCounts[kind], loadedCounts[kind]);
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
                      className="checkbox checkbox-xs checkbox-primary rounded-sm"
                      checked={checked}
                      aria-label={tr("显示{0}事件", kindLabels[kind])}
                      onChange={() => toggleKind(kind)}
                    />
                    <Icon className="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
                    <span>{kindLabels[kind]}</span>
                    {count > 0 ? (
                      <span className="session-kind-check__count">
                        {count}
                        {!complete ? "+" : ""}
                      </span>
                    ) : null}
                  </label>
                );
              })}
              {!allChecked ? (
                <Button variant="ghost" size="xs" onClick={() => setKinds([])}>
                  {tr("重置")}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
        {availability?.sampled ? (
          <AvailabilityNotice title={tr("该会话经过采样")}>
            {tr("时间线只包含已保留事件，事件间隔不代表用户没有操作。")}
          </AvailabilityNotice>
        ) : null}
        {availability?.expiredLogs ? (
          <AvailabilityNotice title={tr("部分日志已经过期")}>
            {tr("其他行为仍可调查，但日志事件可能不完整。")}
          </AvailabilityNotice>
        ) : null}
        {summary && !timeline.isLoading && events.length === 0 ? (
          <>
            {availability?.replay && projectId && sessionId ? (
              <SessionReplayPanel
                projectId={projectId}
                sessionId={sessionId}
                defaultOpen={openReplayRequested || true}
                initialSeekEpochMs={initialReplaySeekEpochMs}
                seekEpochMs={replaySeek.nonce > 0 ? replaySeek.epochMs : null}
                seekNonce={replaySeek.nonce}
                markers={replayMarkers}
                onTimeUpdate={handleReplayTimeUpdate}
              />
            ) : null}
            <SessionState
              title={tr("没有匹配的事件")}
              description={tr("勾选更多事件类型或重置筛选后再试。")}
            />
          </>
        ) : null}
        {events.length ? (
          availability?.replay && projectId && sessionId ? (
            <div className="grid min-w-0 grid-cols-1 gap-4">
              <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(340px,1fr)]">
                <SessionReplayPanel
                  projectId={projectId}
                  sessionId={sessionId}
                  className="xl:sticky xl:top-16"
                  defaultOpen={openReplayRequested || true}
                  initialSeekEpochMs={initialReplaySeekEpochMs}
                  seekEpochMs={replaySeek.nonce > 0 ? replaySeek.epochMs : null}
                  seekNonce={replaySeek.nonce}
                  markers={replayMarkers}
                  onTimeUpdate={handleReplayTimeUpdate}
                />
                <section
                  ref={timelineContainerRef}
                  className={cn(
                    "session-timeline-panel xl:max-h-[600px] xl:overflow-y-auto",
                    timeline.isPlaceholderData && "opacity-70 transition-opacity",
                  )}
                  aria-labelledby="session-timeline-title"
                >
                  <div className="session-timeline-panel__heading xl:!top-0">
                    <h2 id="session-timeline-title">
                      {tr("事件时间线")}{" "}
                      <span className="ml-1 text-xs font-normal text-base-content/60">
                        {events.length}
                        {timeline.hasNextPage ? "+" : ""}
                      </span>
                    </h2>
                    <div className="ml-auto flex items-center gap-1">
                      {anomalies.length > 0 && (
                        <>
                          <span
                            className="text-xs font-medium text-error"
                            title={tr("当前已加载事件中的异常")}
                          >
                            {tr(
                              timeline.hasNextPage ? "已加载 {0} 处异常" : "{0} 处异常",
                              anomalies.length,
                            )}
                          </span>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={tr("上一个异常")}
                            title={tr("上一个异常")}
                            disabled={previousAnomaly === undefined || timeline.isPlaceholderData}
                            onClick={() => {
                              if (previousAnomaly !== undefined)
                                handleSelectEvent(events[previousAnomaly].eventId);
                            }}
                          >
                            <ChevronUpIcon />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={tr("下一个异常")}
                            title={tr("下一个异常")}
                            disabled={nextAnomaly === undefined || timeline.isPlaceholderData}
                            onClick={() => {
                              if (nextAnomaly !== undefined)
                                handleSelectEvent(events[nextAnomaly].eventId);
                            }}
                          >
                            <ChevronDownIcon />
                          </Button>
                          <span aria-hidden className="mx-1 h-4 border-l border-base-300" />
                        </>
                      )}
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-expanded={inspectorOpen}
                        aria-label={inspectorOpen ? tr("收起事件详情") : tr("展开事件详情")}
                        title={inspectorOpen ? tr("收起事件详情") : tr("展开事件详情")}
                        onClick={() => setInspectorOpen((open) => !open)}
                      >
                        {inspectorOpen ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
                      </Button>
                    </div>
                  </div>
                  <SessionTimeline
                    events={events}
                    startedAt={summary?.startedAt ?? events[0]!.timestamp}
                    selectedEventId={replayActiveEventId ?? selected?.eventId}
                    onSelect={(id) => {
                      setReplayActiveEventId(undefined);
                      handleSelectEvent(id);
                    }}
                  />
                  {timeline.hasNextPage ? (
                    <Button
                      variant="outline"
                      className="w-full"
                      disabled={timeline.isFetchingNextPage}
                      onClick={() => void timeline.fetchNextPage()}
                    >
                      {timeline.isFetchingNextPage ? tr("加载中…") : tr("加载更多（每次 100 条）")}
                    </Button>
                  ) : (
                    <p className="session-timeline-end">{tr("已加载当前筛选下的全部事件")}</p>
                  )}
                </section>
              </div>
              {inspectorOpen && (
                <div className="[&_.session-event-inspector]:static [&_.session-inspector-card]:max-h-none">
                  <EventInspector
                    event={selected}
                    startedAt={summary?.startedAt ?? events[0]!.timestamp}
                    eventIndex={selectedIndex}
                    totalEvents={events.length}
                    onSelectPrev={() => {
                      if (selectedIndex > 0) handleSelectEvent(events[selectedIndex - 1].eventId);
                    }}
                    onSelectNext={() => {
                      if (selectedIndex >= 0 && selectedIndex < events.length - 1)
                        handleSelectEvent(events[selectedIndex + 1].eventId);
                    }}
                    projectId={projectId!}
                    from={from!}
                    to={to!}
                  />
                </div>
              )}
            </div>
          ) : (
            <div
              ref={observeSessionHeader}
              className="session-investigation-workspace"
              data-inspector={inspectorOpen}
            >
              <section
                className={cn(
                  "session-timeline-panel",
                  timeline.isPlaceholderData && "opacity-70 transition-opacity",
                )}
                aria-labelledby="session-timeline-title"
              >
                <div className="session-timeline-panel__heading">
                  <h2 id="session-timeline-title">
                    {tr("事件时间线")}{" "}
                    <span className="ml-1 text-xs font-normal text-base-content/60">
                      {events.length}
                      {timeline.hasNextPage ? "+" : ""}
                    </span>
                  </h2>
                  <div className="ml-auto flex items-center gap-1">
                    {anomalies.length > 0 && (
                      <>
                        <span
                          className="text-xs font-medium text-error"
                          title={tr("当前已加载事件中的异常")}
                        >
                          {tr(
                            timeline.hasNextPage ? "已加载 {0} 处异常" : "{0} 处异常",
                            anomalies.length,
                          )}
                        </span>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={tr("上一个异常")}
                          title={tr("上一个异常")}
                          disabled={previousAnomaly === undefined || timeline.isPlaceholderData}
                          onClick={() => {
                            if (previousAnomaly !== undefined)
                              selectEvent(events[previousAnomaly].eventId);
                          }}
                        >
                          <ChevronUpIcon />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={tr("下一个异常")}
                          title={tr("下一个异常")}
                          disabled={nextAnomaly === undefined || timeline.isPlaceholderData}
                          onClick={() => {
                            if (nextAnomaly !== undefined) selectEvent(events[nextAnomaly].eventId);
                          }}
                        >
                          <ChevronDownIcon />
                        </Button>
                        <span aria-hidden className="mx-1 h-4 border-l border-base-300" />
                      </>
                    )}
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-expanded={inspectorOpen}
                      aria-label={inspectorOpen ? tr("收起事件详情") : tr("展开事件详情")}
                      title={inspectorOpen ? tr("收起事件详情") : tr("展开事件详情")}
                      onClick={() => setInspectorOpen((open) => !open)}
                    >
                      {inspectorOpen ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
                    </Button>
                  </div>
                </div>
                <SessionTimeline
                  events={events}
                  startedAt={summary?.startedAt ?? events[0]!.timestamp}
                  selectedEventId={replayActiveEventId ?? selected?.eventId}
                  onSelect={(id) => {
                    setReplayActiveEventId(undefined);
                    handleSelectEvent(id);
                  }}
                />
                {timeline.hasNextPage ? (
                  <Button
                    variant="outline"
                    className="w-full"
                    disabled={timeline.isFetchingNextPage}
                    onClick={() => void timeline.fetchNextPage()}
                  >
                    {timeline.isFetchingNextPage ? tr("加载中…") : tr("加载更多（每次 100 条）")}
                  </Button>
                ) : (
                  <p className="session-timeline-end">{tr("已加载当前筛选下的全部事件")}</p>
                )}
              </section>
              {inspectorOpen && (
                <EventInspector
                  event={selected}
                  startedAt={summary?.startedAt ?? events[0]!.timestamp}
                  eventIndex={selectedIndex}
                  totalEvents={events.length}
                  onSelectPrev={() => {
                    if (selectedIndex > 0) selectEvent(events[selectedIndex - 1].eventId);
                  }}
                  onSelectNext={() => {
                    if (selectedIndex >= 0 && selectedIndex < events.length - 1)
                      selectEvent(events[selectedIndex + 1].eventId);
                  }}
                  projectId={projectId!}
                  from={from!}
                  to={to!}
                />
              )}
            </div>
          )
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
    <section className="session-metrics" aria-label={tr("会话指标")}>
      <div>
        <span>{tr("时长")}</span>
        <strong>{formatDuration(summary.durationSeconds)}</strong>
      </div>
      <div>
        <span>{tr("页面")}</span>
        <strong>{summary.pageViews.toLocaleString(formatLocale)}</strong>
      </div>
      <div>
        <span>{tr("事件")}</span>
        <strong>{summary.events.toLocaleString(formatLocale)}</strong>
      </div>
      <button
        type="button"
        className={cn("session-metrics__action", errorFilterActive && "is-active")}
        disabled={summary.errors === 0 && !errorFilterActive}
        title={errorFilterActive ? tr("重置") : tr("点击筛选")}
        aria-pressed={errorFilterActive}
        onClick={() => onToggleKind("error")}
      >
        <span>{tr("错误")}</span>
        <strong className={summary.errors > 0 ? "text-error" : undefined}>
          {summary.errors.toLocaleString(formatLocale)}
        </strong>
      </button>
      <button
        type="button"
        className={cn("session-metrics__action", apiFilterActive && "is-active")}
        disabled={summary.apiFailures === 0 && !apiFilterActive}
        title={apiFilterActive ? tr("重置") : tr("点击查看 API")}
        aria-pressed={apiFilterActive}
        onClick={() => onToggleKind("api")}
      >
        <span>{tr("API 失败")}</span>
        <strong className={summary.apiFailures > 0 ? "text-warning" : undefined}>
          {summary.apiFailures.toLocaleString(formatLocale)}
        </strong>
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
  if (rating === "unknown") return null;
  const tone =
    rating === "poor" ? "text-error" : rating === "needs-improvement" ? "text-warning" : undefined;
  return (
    <div>
      <span>{label}</span>
      <strong title={ratingLabel(rating)} className={tone}>
        {value}
      </strong>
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
    const target = selectedRef.current;
    if (!target) return;
    const stage = target.closest("details");
    if (stage) stage.open = true;
    if (new URLSearchParams(window.location.search).has("event"))
      target.scrollIntoView({ block: "nearest" });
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
          <details open key={group.events[0].eventId} className="session-route-stage group/stage">
            <summary className="session-route-stage__header">
              <ChevronDownIcon
                aria-hidden
                className="size-4 shrink-0 -rotate-90 group-open/stage:rotate-0"
              />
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
                {stageSummary.anomalies > 0 && (
                  <span className="badge badge-soft badge-xs badge-error">
                    {tr("{0} 处异常", stageSummary.anomalies)}
                  </span>
                )}
                {stageSummary.durationSeconds > 0 ? (
                  <span className="hidden items-center gap-1 tabular-nums sm:inline-flex">
                    <Clock3Icon className="size-3 opacity-70" aria-hidden="true" />
                    {formatDuration(stageSummary.durationSeconds)}
                  </span>
                ) : null}
                <span className="tabular-nums">{tr("{0} 条", group.events.length)}</span>
              </div>
            </summary>
            <ol className="session-timeline-list">
              {group.events.map((event, index) => {
                const active = event.eventId === selectedEventId;
                const compact = event.kind === "web_vital";
                return (
                  <Fragment key={event.eventId}>
                    <TimelineGap
                      previous={group.events[index - 1]?.timestamp}
                      at={event.timestamp}
                    />
                    <li>
                      <button
                        ref={active ? selectedRef : undefined}
                        type="button"
                        data-session-event-id={event.eventId}
                        data-tone={eventTone(event)}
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
                        <TimelineEventContent
                          event={event}
                          time={
                            <time
                              className="session-timeline-event__time"
                              dateTime={event.timestamp}
                              title={formatDateTime(event.timestamp)}
                            >
                              {relativeTime(startedAt, event.timestamp)}
                            </time>
                          }
                          description={eventDescription(event, group.route)}
                        />
                      </button>
                    </li>
                  </Fragment>
                );
              })}
            </ol>
          </details>
        );
      })}
    </div>
  );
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
    <aside className="session-event-inspector" aria-label={tr("事件检查器")}>
      <Card className="session-inspector-card">
        <CardHeader className="min-w-0 grid-cols-[minmax(0,1fr)] shrink-0 border-b">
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
                aria-label={tr("上一条事件")}
              >
                <ChevronUpIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={eventIndex < 0 || eventIndex >= totalEvents - 1}
                onClick={onSelectNext}
                aria-label={tr("下一条事件")}
              >
                <ChevronDownIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => void copyText(event.eventId, tr("已复制事件 ID"))}
                aria-label={tr("复制事件 ID")}
                title={tr("复制事件 ID")}
              >
                <CopyIcon />
              </Button>
            </div>
          </div>
          <CardTitle className="mt-2.5 min-w-0 [overflow-wrap:anywhere] font-mono text-[15px] leading-snug">
            {titleText}
          </CardTitle>
        </CardHeader>

        <CardContent className="session-inspector-body grid gap-5">
          <EventHighlight event={event} />

          <dl className="session-inspector-fields">
            <InspectorField
              label={tr("发生时间")}
              value={`${relativeTime(startedAt, event.timestamp)} · ${formatDateTime(event.timestamp)}`}
            />
            {event.route || event.pageUrl ? (
              <InspectorField label={tr("路由")} value={event.route || event.pageUrl || ""} />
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
            <StructuredData title={tr("属性")} data={event.attributes} />
          ) : null}
          {Object.keys(event.measurements ?? {}).length ? (
            <StructuredData title={tr("测量值")} data={event.measurements ?? {}} />
          ) : null}

          {metaFields.length ? (
            <details className="collapse collapse-arrow rounded-box border border-base-300 bg-base-200/40">
              <summary className="collapse-title min-h-0 px-3.5 py-2.5 text-xs font-medium text-base-content/70">
                {tr("元信息")}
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
              <ConsoleLink
                href={`/projects/${encodeURIComponent(projectId)}/issues/${encodeURIComponent(event.fingerprint)}?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}&event=${encodeURIComponent(event.eventId)}`}
              >
                {tr("查看 Issue 与源码")}
                <ExternalLinkIcon data-icon="inline-end" />
              </ConsoleLink>
            </Button>
          ) : null}
          {apiHref ? (
            <Button asChild variant="outline" className="w-full">
              <ConsoleLink href={apiHref}>
                {tr("在 API 分析中查看")}
                <ExternalLinkIcon data-icon="inline-end" />
              </ConsoleLink>
            </Button>
          ) : null}
          {logHref ? (
            <Button asChild variant="outline" className="w-full">
              <ConsoleLink href={logHref}>
                {tr("在日志中查看")}
                <ExternalLinkIcon data-icon="inline-end" />
              </ConsoleLink>
            </Button>
          ) : null}
          {resourceHref ? (
            <Button asChild variant="outline" className="w-full">
              <ConsoleLink href={resourceHref}>
                {tr("在静态资源中查看")}
                <ExternalLinkIcon data-icon="inline-end" />
              </ConsoleLink>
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
            <span>{tr("状态")}</span>
            <strong className={failed ? "text-error" : undefined}>
              {event.resourceStatus || (failed ? tr("失败") : "—")}
            </strong>
          </div>
          <div>
            <span>{tr("耗时")}</span>
            <strong>
              {failed || event.durationMs === undefined
                ? "—"
                : `${Math.round(event.durationMs)} ms`}
            </strong>
          </div>
          <div>
            <span>{tr("传输大小")}</span>
            <strong>
              {event.resourceCacheHit
                ? tr("缓存")
                : event.transferSize
                  ? formatResourceBytes(event.transferSize)
                  : "—"}
            </strong>
          </div>
        </div>
        {failed ? (
          <div className="alert alert-soft alert-error py-2 text-xs">
            <span>
              {tr("资源加载失败")}
              {event.resourceStatus ? `${tr("（")}HTTP ${event.resourceStatus}${tr("）")}` : ""}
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
            <span>{tr("状态")}</span>
            <strong className={statusTone}>{event.apiStatus || "—"}</strong>
          </div>
          <div>
            <span>{tr("耗时")}</span>
            <strong>
              {event.durationMs !== undefined ? `${Math.round(event.durationMs)} ms` : "—"}
            </strong>
          </div>
          <div>
            <span>{tr("传输大小")}</span>
            <strong>
              {event.transferSize !== undefined ? formatBytes(event.transferSize) : "—"}
            </strong>
          </div>
        </div>
        {event.apiFailure ? (
          <div className="alert alert-soft alert-error py-2 text-xs">
            <span>
              {tr("失败原因：")}
              {event.apiFailure}
            </span>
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
          {event.handled !== undefined ? ` · ${event.handled ? tr("已捕获") : tr("未捕获")}` : ""}
          {repeatLabel(event.repeatCount) ? ` · ${repeatLabel(event.repeatCount)}` : ""}
        </div>
        <p className="mt-1 break-words font-mono text-xs leading-relaxed text-base-content">
          {event.errorMessage || tr("无错误消息")}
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
            {tr("良好 ≤ ")}
            {threshold.good}
            {unit}
            {tr(" · 较差 >")} {threshold.poor}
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
          <span className="text-xs text-base-content/65">{tr("元素选择器")}</span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => void copyText(event.attributes.selector!, tr("已复制选择器"))}
          >
            <CopyIcon data-icon="inline-start" />
            {tr("复制")}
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
        <div className="mb-1 text-xs text-base-content/65">{tr("日志正文")}</div>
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
            aria-label={tr("复制{0}", copyLabel)}
            title={tr("复制{0}", copyLabel)}
            onClick={() => void copyText(value, tr("已复制{0}", copyLabel))}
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
          onClick={() => void copyText(JSON.stringify(data, null, 2), tr("已复制{0} JSON", title))}
        >
          <CopyIcon data-icon="inline-start" />
          {tr("复制 JSON")}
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
  let anomalies = 0;
  let pageTitle: string | undefined;
  for (const event of events) {
    if (isTimelineAnomaly(event)) anomalies++;
    if (!pageTitle && (event.kind === "page_view" || event.kind === "navigation")) {
      pageTitle = event.pageTitle;
    }
  }
  const first = events[0] ? new Date(events[0].timestamp).getTime() : 0;
  const last = events.at(-1) ? new Date(events.at(-1)!.timestamp).getTime() : 0;
  const durationSeconds = first && last ? Math.max(0, Math.round((last - first) / 1000)) : 0;
  return { anomalies, pageTitle, durationSeconds };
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
    else if (event.kind === "web_vital") counts.performance += 1;
    else counts[event.kind] += 1;
  }
  return counts;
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
    const route = event.route || event.pageUrl || groups.at(-1)?.route || tr("未识别页面");
    const last = groups.at(-1);
    if (!last || last.route !== route || event.kind === "navigation")
      groups.push({ route, events: [event] });
    else last.events.push(event);
  }
  return groups;
}

function visibleKindIcon(kind: VisibleKind) {
  if (kind === "page") return PanelsTopLeftIcon;
  if (kind === "log") return ScrollTextIcon;
  if (kind === "performance") return GaugeIcon;
  return eventIcons[kind];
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
        ? { label: tr("指纹"), value: event.fingerprint, mono: true, copyLabel: tr("错误指纹") }
        : undefined,
      event.errorMechanism ? { label: tr("捕获机制"), value: event.errorMechanism } : undefined,
      repeatLabel(event.repeatCount)
        ? { label: tr("重复次数"), value: repeatLabel(event.repeatCount)! }
        : undefined,
    );
  } else if (event.kind === "resource") {
    items.push(
      event.resourceUrl
        ? { label: tr("完整地址"), value: event.resourceUrl, mono: true, copyLabel: tr("资源地址") }
        : undefined,
      { label: tr("资源类型"), value: resourceTypeLabel(event.resourceType ?? "other") },
      {
        label: tr("加载结果"),
        value:
          event.resourceSuccess === false
            ? tr("失败{0}", event.resourceStatus ? ` · HTTP ${event.resourceStatus}` : "")
            : event.resourceCacheHit
              ? tr("成功 · 缓存命中")
              : tr("成功{0}", event.resourceStatus ? ` · HTTP ${event.resourceStatus}` : ""),
      },
    );
  } else if (event.kind === "api") {
    items.push(
      event.apiUrl
        ? { label: tr("完整地址"), value: event.apiUrl, mono: true, copyLabel: tr("请求地址") }
        : undefined,
      event.traceId
        ? { label: tr("链路 ID"), value: event.traceId, mono: true, copyLabel: tr("链路 ID") }
        : undefined,
      event.spanId
        ? { label: "Span ID", value: event.spanId, mono: true, copyLabel: "Span ID" }
        : undefined,
    );
  } else if (event.kind === "log") {
    items.push(
      event.logLevel ? { label: tr("级别"), value: event.logLevel.toUpperCase() } : undefined,
      event.logger ? { label: tr("日志来源"), value: event.logger, mono: true } : undefined,
      event.traceId
        ? { label: tr("链路 ID"), value: event.traceId, mono: true, copyLabel: tr("链路 ID") }
        : undefined,
    );
  } else if (event.kind === "web_vital") {
    items.push(
      event.metricDelta !== undefined
        ? { label: tr("变化量"), value: String(event.metricDelta), mono: true }
        : undefined,
    );
  } else if (event.kind === "custom" || event.kind === "click") {
    items.push(
      event.title ? { label: tr("事件名"), value: event.title, mono: true } : undefined,
      event.pageTitle ? { label: tr("页面标题"), value: event.pageTitle } : undefined,
      event.pageUrl
        ? { label: tr("页面 URL"), value: event.pageUrl, mono: true, copyLabel: tr("页面 URL") }
        : undefined,
    );
  } else {
    items.push(
      event.pageTitle ? { label: tr("页面标题"), value: event.pageTitle } : undefined,
      event.navigationType ? { label: tr("导航类型"), value: event.navigationType } : undefined,
      event.pageUrl
        ? { label: tr("页面 URL"), value: event.pageUrl, mono: true, copyLabel: tr("页面 URL") }
        : undefined,
    );
  }
  return items.filter((item): item is InspectorFieldItem => Boolean(item));
}

function inspectorMetaFields(event: SessionTimelineEvent): InspectorFieldItem[] {
  const items: Array<InspectorFieldItem | undefined> = [
    { label: tr("事件 ID"), value: event.eventId, mono: true, copyLabel: tr("事件 ID") },
    event.receivedAt
      ? { label: tr("接收时间"), value: formatDateTime(event.receivedAt) }
      : undefined,
    event.environment ? { label: tr("环境"), value: event.environment } : undefined,
    event.release ? { label: tr("版本"), value: event.release, mono: true } : undefined,
    event.sampleRate !== undefined
      ? { label: tr("采样率"), value: `${Math.round(event.sampleRate * 100)}%` }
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

function formatLcpMs(milliseconds: number) {
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  return `${(milliseconds / 1000).toFixed(2)} s`;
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
    toast.error(tr("复制失败，请手动复制"));
  }
}

function observeSessionHeader(workspace: HTMLDivElement | null) {
  const header = workspace?.closest("main")?.querySelector<HTMLElement>(".app-sticky-header");
  if (!workspace || !header) return;
  const update = () => {
    const top = parseFloat(getComputedStyle(header).top) || 0;
    workspace.style.setProperty("--session-top", top + header.offsetHeight + "px");
  };
  const observer = new ResizeObserver(update);
  observer.observe(header);
  update();
  window.addEventListener("resize", update);
  return () => {
    observer.disconnect();
    window.removeEventListener("resize", update);
  };
}
