import { nativeDiagnosis } from "./nativeDiagnosis";
import { tr } from "@/i18n/issues";
import { locale, formatLocale } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronDownIcon,
  CopyIcon,
  FileIcon,
  GlobeIcon,
  TagIcon,
  EllipsisIcon,
  EyeOffIcon,
  FingerprintIcon,
  LinkIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { MemberLabel } from "@/components/account/MemberLabel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
} from "@/components/layout/ConsolePage";
import { AsyncError } from "@/components/ui/AsyncState";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getEvent,
  getIssueDetail,
  getIssueEvents,
  serializeIssueFilters,
  updateIssue,
  type EventDetail,
  type IssueDetailResponse,
  type IssueEventPage,
  type IssuesResponse,
  type StoredIssueStatus,
  type IssueFilters,
} from "@/lib/api/issues";
import {
  getProject,
  isNativeSDKPlatform,
  listMembers,
  type Project,
  type SDKPlatform,
} from "@/lib/api/projects";
import { sessionEventHref } from "@/lib/api/sessions";
import { SessionReplayPanel } from "@/features/sessions/replay/SessionReplayPanel";
import { culpritFrame } from "./displayFrames";
import { EventBreadcrumbs, EventRelatedApis, FactGrid } from "./EventContext";
import { eventFacts, repeatLabel, sampleTags } from "./eventFacts";
import {
  BrowserBrandIcon,
  DeviceTypeIcon,
  OsBrandIcon,
} from "@/features/sessions/SessionClientMeta";
import { countryLabel, deviceLabel } from "@/features/filters/dimensionLabels";
import { withTimePreset } from "./issueTime";
import { IssueSourceBadge } from "./IssueSourceBadge";
import { IssueStatusLabel } from "./IssueStatusLabel";
import { StackTrace } from "./StackTrace";
import { TagPreview } from "./TagSummary";
import { activeTags, tagTitle, tagPatch, tagValueLabel, type TagFilterKey } from "./tagLabels";
import { useIssueFilters } from "./useIssueFilters";
import { IssueTrend } from "./IssueTrend";
import { coverLastSeen, formatAbsoluteTime, formatRelativeTime, isNewInRange } from "./issueTime";
import { TIME_SERIES_MAX_POINTS } from "@/lib/charts/timeSeries";
import "./issues.css";
import { writeClipboardText } from "@/lib/clipboard";

export function IssueDetailPage() {
  const { projectId, fingerprint } = useParams({ strict: false }) as {
    projectId?: string;
    fingerprint?: string;
  };
  const {
    data: project,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: ["project", projectId],
    queryFn: ({ signal }) => getProject(projectId!, signal),
    enabled: Boolean(projectId && fingerprint),
  });
  if (!projectId || !fingerprint)
    return <IssueDetailError title={tr("链接无效")} description={tr("项目或问题指纹缺失。")} />;
  if (isLoading) return <IssueDetailSkeleton />;
  if (error)
    return (
      <ConsolePage width="fluid">
        <AsyncError
          error={error}
          title={tr("无法加载项目")}
          remediation={tr("请确认项目链接和访问权限，或稍后重试。")}
          onRetry={() => void refetch()}
        />
      </ConsolePage>
    );
  if (!project)
    return (
      <IssueDetailError
        title={tr("项目不可用")}
        description={tr("项目不存在，或当前账号没有访问权限。")}
      />
    );
  return (
    <ProjectIssueDetail
      project={project}
      organizationId={project.organizationId}
      fingerprint={fingerprint}
    />
  );
}

function ProjectIssueDetail({
  project,
  organizationId,
  fingerprint,
}: {
  project: Project;
  organizationId: string;
  fingerprint: string;
}) {
  const { filters, update } = useIssueFilters(project.id);
  // A changed analysis context owns a fresh sample selection and pagination.
  const scope = JSON.stringify([
    project.id,
    fingerprint,
    filters.from,
    filters.to,
    filters.environment,
    filters.release,
    filters.browser,
    filters.deviceType,
    filters.country,
    filters.route,
    filters.q,
  ]);
  return (
    <IssueInvestigation
      key={scope}
      project={project}
      organizationId={organizationId}
      fingerprint={fingerprint}
      filters={filters}
      onFilter={(key, value) => {
        const patch = tagPatch(filters, key, value);
        if (!patch) {
          toast.error(tr("标签或查询超出搜索限制"));
          return;
        }
        update({ ...patch, cursor: undefined });
      }}
    />
  );
}

const issueSidebarKey = "openrum-issue-sidebar-collapsed";

function readSidebarCollapsed() {
  try {
    return window.localStorage.getItem(issueSidebarKey) === "true";
  } catch {
    return false;
  }
}

function IssueInvestigation({
  project,
  organizationId,
  fingerprint,
  filters: requestedFilters,
  onFilter,
}: {
  project: Project;
  organizationId: string;
  fingerprint: string;
  filters: IssueFilters;
  onFilter: (key: TagFilterKey, value?: string) => void;
}) {
  const queryClient = useQueryClient();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const toggleSidebar = () => {
    setSidebarCollapsed(!sidebarCollapsed);
    try {
      window.localStorage.setItem(issueSidebarKey, String(!sidebarCollapsed));
    } catch {
      // The current page still works when storage is blocked.
    }
  };
  const sidebarLabel = sidebarCollapsed ? tr("展开问题信息") : tr("收起问题信息");
  // Coming from the Issue list, its row already holds the header and counts, so the page can
  // show them at once and only the trend waits for the detail response.
  const [listed] = useState(() => listedIssue(queryClient, project.id, fingerprint));
  // The newest event this page has heard of; the range ends after it so its sample shows.
  const [lastSeenAt, setLastSeenAt] = useState(listed?.lastSeenAt);
  const filters = useMemo(
    () => coverLastSeen(requestedFilters, lastSeenAt),
    [requestedFilters, lastSeenAt],
  );
  const detailKey = [
    "issue",
    project.id,
    fingerprint,
    filters.from.toISOString(),
    filters.to.toISOString(),
    filters.environment,
    filters.release,
    filters.browser,
    filters.deviceType,
    filters.country,
    filters.route,
    filters.q,
    TIME_SERIES_MAX_POINTS,
  ] as const;
  const detail = useQuery({
    queryKey: detailKey,
    queryFn: ({ signal }) => getIssueDetail(filters, fingerprint, signal),
  });
  const [assignmentOpen, setAssignmentOpen] = useState(false);
  const members = useQuery({
    queryKey: ["members", organizationId],
    queryFn: () => listMembers(organizationId),
    enabled: Boolean((detail.data?.issue ?? listed)?.assigneeUserId) || assignmentOpen,
    retry: false,
    staleTime: 60_000,
  });
  const detailLastSeenAt = detail.data?.issue.lastSeenAt;
  if (detailLastSeenAt && (!lastSeenAt || Date.parse(detailLastSeenAt) > Date.parse(lastSeenAt))) {
    setLastSeenAt(detailLastSeenAt);
  }
  // selectLast continues from the oldest event on a page reached by moving to older ones.
  const [eventPage, setEventPage] = useState<IssueEventPage & { selectLast?: boolean }>({});
  const samples = useQuery({
    queryKey: [
      "issue-events",
      project.id,
      fingerprint,
      filters.from.toISOString(),
      filters.to.toISOString(),
      filters.environment,
      filters.release,
      filters.browser,
      filters.deviceType,
      filters.country,
      filters.route,
      filters.q,
      eventPage.cursor,
      eventPage.toward,
    ],
    queryFn: ({ signal }) =>
      getIssueEvents(
        filters,
        fingerprint,
        { cursor: eventPage.cursor, toward: eventPage.toward },
        signal,
      ),
  });
  const [selectedEventId, setSelectedEventId] = useState<string | undefined>(
    () => new URLSearchParams(window.location.search).get("event") ?? undefined,
  );
  const [eventSelectionTouched, setEventSelectionTouched] = useState(() =>
    Boolean(new URLSearchParams(window.location.search).get("event")),
  );
  const [emptyRequestsFor, setEmptyRequestsFor] = useState<string>();
  const [sections, setSections] = useState<Record<EventSectionId, boolean>>({
    "event-stack": true,
    "event-replay": true,
    "event-breadcrumbs": true,
    "event-requests": true,
    "event-tags": false,
  });
  const pageEvents = samples.data?.events ?? [];
  const eventId =
    selectedEventId ??
    (eventPage.selectLast ? pageEvents[pageEvents.length - 1] : pageEvents[0])?.eventId;
  useEffect(() => {
    if (!eventSelectionTouched || !eventId) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("event") === eventId) return;
    url.searchParams.set("event", eventId);
    window.history.replaceState(window.history.state, "", url);
  }, [eventId, eventSelectionTouched]);
  const event = useQuery({
    queryKey: ["event", eventId],
    queryFn: ({ signal }) => getEvent(eventId!, signal),
    enabled: Boolean(eventId),
  });
  const mutation = useMutation({
    mutationFn: (patch: { status?: StoredIssueStatus; assigneeUserId?: string }) =>
      updateIssue(filters, fingerprint, patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: detailKey });
      const previous = queryClient.getQueryData<IssueDetailResponse>(detailKey);
      queryClient.setQueryData<IssueDetailResponse>(detailKey, (current) =>
        current
          ? {
              ...current,
              issue: {
                ...current.issue,
                ...(patch.status ? { status: patch.status } : {}),
                ...(patch.assigneeUserId !== undefined
                  ? { assigneeUserId: patch.assigneeUserId || null }
                  : {}),
              },
            }
          : current,
      );
      return { previous };
    },
    onError: (_error, _patch, context) => queryClient.setQueryData(detailKey, context?.previous),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["issues", project.id] });
      void queryClient.invalidateQueries({ queryKey: ["issue", project.id, fingerprint] });
    },
  });
  const applyChange = (patch: { status?: StoredIssueStatus; assigneeUserId?: string }) => {
    mutation.mutate(patch);
  };
  const canChange = project.role !== "viewer";
  // Changes wait for the stored Issue, so they never land on the list's copy.
  const busy = mutation.isPending || !detail.data;
  const sampleIndex = pageEvents.findIndex((item) => item.eventId === eventId);
  const newerCursor = samples.data?.newerCursor;
  const olderCursor = samples.data?.nextCursor;
  const canNewer = sampleIndex > 0 || Boolean(newerCursor);
  const canOlder =
    (sampleIndex >= 0 && sampleIndex < pageEvents.length - 1) || Boolean(olderCursor);
  const eventCard = useRef<HTMLElement>(null);
  const [reservedHeight, setReservedHeight] = useState(0);
  const loadingSample = samples.isLoading || event.isLoading;
  // Measure only on navigation, before the outgoing sample unmounts.
  const reserveSampleSpace = () => {
    if (!loadingSample) setReservedHeight(eventCard.current?.offsetHeight ?? 0);
  };
  const selectEvent = (id: string) => {
    reserveSampleSpace();
    setEventSelectionTouched(true);
    setSelectedEventId(id);
  };
  const goToPage = (page: IssueEventPage & { selectLast?: boolean }) => {
    setEventSelectionTouched(true);
    reserveSampleSpace();
    setEventPage(page);
    setSelectedEventId(undefined);
  };
  const navigation = {
    latest: () => goToPage({}),
    oldest: () => goToPage({ toward: "oldest", selectLast: true }),
    newer: () => {
      if (sampleIndex > 0) selectEvent(pageEvents[sampleIndex - 1].eventId);
      else if (newerCursor) goToPage({ cursor: newerCursor, toward: "newer", selectLast: true });
    },
    older: () => {
      if (sampleIndex >= 0 && sampleIndex < pageEvents.length - 1)
        selectEvent(pageEvents[sampleIndex + 1].eventId);
      else if (olderCursor) goToPage({ cursor: olderCursor });
    },
  };
  useEffect(() => {
    const onKeyDown = (keyboardEvent: KeyboardEvent) => {
      if (
        keyboardEvent.defaultPrevented ||
        keyboardEvent.metaKey ||
        keyboardEvent.ctrlKey ||
        keyboardEvent.altKey
      ) {
        return;
      }
      const target = keyboardEvent.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      const key = keyboardEvent.key.toLowerCase();
      if ((key === "k" || key === "[") && canNewer) {
        keyboardEvent.preventDefault();
        navigation.newer();
      } else if ((key === "j" || key === "]") && canOlder) {
        keyboardEvent.preventDefault();
        navigation.older();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const trendStrip = useMemo(
    () =>
      detail.data ? (
        <IssueTrend
          trend={detail.data.trend}
          range={detail.data}
          totals={detail.data.issue}
          tags={
            <TagPreview
              fingerprint={detail.data.issue.fingerprint}
              sdkPlatform={project.sdkPlatform}
              facets={detail.data.facets}
              total={detail.data.issue.events}
              filters={filters}
              onFilter={onFilter}
            />
          }
        />
      ) : (
        <Skeleton className="h-40" aria-label={tr("正在加载趋势")} />
      ),
    [detail.data, filters, onFilter, project.sdkPlatform],
  );

  if (detail.isLoading && !listed) return <IssueDetailSkeleton />;
  const issue = detail.data?.issue ?? listed;
  if (detail.error || !issue)
    return (
      <IssueDetailError
        title={tr("无法加载问题详情")}
        description={tr("筛选条件已保留，请检查查询服务后重试。")}
        onRetry={() => void detail.refetch()}
      />
    );
  const isNew = isNewInRange(issue.firstSeenAt, filters.from);
  const culprit = event.data ? culpritFrame(event.data) : undefined;
  const assignee = members.data?.members.find((member) => member.userId === issue.assigneeUserId);
  const assigneeLabel = assignee ? <MemberLabel member={assignee} /> : tr("已分配成员");
  const assignmentOptions = (
    <DropdownMenuRadioGroup
      value={issue.assigneeUserId ?? ""}
      onValueChange={(userId) => {
        if (userId !== (issue.assigneeUserId ?? "")) applyChange({ assigneeUserId: userId });
      }}
    >
      <DropdownMenuRadioItem disabled={busy} value="">
        {tr("未分配")}
      </DropdownMenuRadioItem>
      {members.isLoading ? (
        <DropdownMenuItem disabled>{tr("正在加载成员…")}</DropdownMenuItem>
      ) : null}
      {members.error ? (
        <DropdownMenuItem
          onSelect={(e) => {
            e.preventDefault();
            void members.refetch();
          }}
        >
          <RotateCcwIcon />
          {tr("重新加载成员")}
        </DropdownMenuItem>
      ) : null}
      {members.data?.members.map((member) => (
        <DropdownMenuRadioItem disabled={busy} key={member.userId} value={member.userId}>
          <MemberLabel member={member} />
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
  const copy = async (text: string, success: string) => {
    try {
      await writeClipboardText(text);
      toast.success(success);
    } catch {
      toast.error(tr("复制失败，请手动复制"));
    }
  };
  const emptyRequests = event.data?.relatedApis.length === 0;
  const openSections = emptyRequests
    ? { ...sections, "event-requests": emptyRequestsFor === eventId }
    : sections;
  const setSectionOpen = (id: EventSectionId, open: boolean) => {
    if (id === "event-requests" && emptyRequests) {
      setEmptyRequestsFor(open ? eventId : undefined);
      return;
    }
    setSections((current) => (current[id] === open ? current : { ...current, [id]: open }));
  };
  const jumpToSection = (id: EventSectionId) => {
    setSectionOpen(id, true);
    window.requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    });
  };
  const isLatest = Boolean(samples.data) && !newerCursor && sampleIndex === 0;
  const isOldest = Boolean(samples.data) && !olderCursor && sampleIndex === pageEvents.length - 1;
  const releases = detail.data?.facets.releases ?? [];
  const releaseTotal = Math.max(
    issue.events,
    releases.reduce((sum, item) => sum + item.events, 0),
    1,
  );
  return (
    <ConsolePage width="fluid" className="issue-investigation">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex items-center justify-between">
          <a
            className="issue-back-link"
            href={`/projects/${encodeURIComponent(project.id)}/issues?${withTimePreset(serializeIssueFilters(filters))}`}
          >
            <ChevronLeftIcon aria-hidden="true" className="size-4" />
            {tr("错误问题")}
          </a>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="issue-sidebar-toggle -my-1.5"
            aria-label={sidebarLabel}
            title={sidebarLabel}
            aria-controls="issue-sidebar"
            aria-expanded={!sidebarCollapsed}
            onClick={toggleSidebar}
          >
            {sidebarCollapsed ? <PanelRightOpenIcon /> : <PanelRightCloseIcon />}
          </Button>
        </div>
        <ConsolePageHeader
          documentTitle={issue.errorType}
          title={
            <span className="issue-title-row">
              <span className="issue-title-type">{issue.errorType}</span>
              {culprit ? (
                <span className="issue-title-culprit" title={culprit.location}>
                  {culprit.function ? (
                    <>
                      <strong>{culprit.function}</strong> ·{" "}
                    </>
                  ) : null}
                  {culprit.file}
                </span>
              ) : null}
            </span>
          }
          description={
            <span className="issue-header-summary">
              <span className="issue-header-message">{issue.title}</span>
              <span className="issue-header-badges">
                <IssueStatusLabel status={issue.status} />
                <IssueSourceBadge source={issue.errorSource} />
                {isNew ? (
                  <Badge
                    variant="destructive"
                    className="issue-new-badge"
                    title={tr("首次发生在当前时间范围内")}
                  >
                    {tr("新问题")}
                  </Badge>
                ) : null}
                <span>
                  {tr("最近")}{" "}
                  <time dateTime={issue.lastSeenAt} title={formatAbsoluteTime(issue.lastSeenAt)}>
                    {formatRelativeTime(issue.lastSeenAt)}
                  </time>
                </span>
              </span>
            </span>
          }
          actions={
            <div className="issue-workflow">
              {issue.status === "unresolved" || issue.status === "regressed" ? (
                <>
                  <Button
                    disabled={!canChange || busy}
                    onClick={() => applyChange({ status: "resolved" })}
                  >
                    <CheckIcon />
                    {tr("标记解决")}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={!canChange || busy}
                    onClick={() => applyChange({ status: "ignored" })}
                  >
                    <EyeOffIcon />
                    {tr("忽略")}
                  </Button>
                </>
              ) : (
                <Button
                  disabled={!canChange || busy}
                  onClick={() => applyChange({ status: "unresolved" })}
                >
                  <RotateCcwIcon />
                  {tr("重新打开")}
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label={tr("更多操作")}>
                    <EllipsisIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-max">
                  {canChange ? (
                    <>
                      <DropdownMenuSub onOpenChange={setAssignmentOpen}>
                        <DropdownMenuSubTrigger disabled={busy}>
                          <UserRoundIcon />
                          {tr("分配负责人")}
                        </DropdownMenuSubTrigger>
                        <DropdownMenuPortal>
                          <DropdownMenuSubContent
                            collisionPadding={8}
                            className="issue-assignment-menu"
                          >
                            {assignmentOptions}
                          </DropdownMenuSubContent>
                        </DropdownMenuPortal>
                      </DropdownMenuSub>
                      <DropdownMenuSeparator />
                    </>
                  ) : null}
                  <DropdownMenuItem
                    onSelect={() => void copy(window.location.href, tr("问题链接已复制"))}
                  >
                    <LinkIcon />
                    {tr("复制问题链接")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void copy(issue.fingerprint, tr("指纹已复制"))}>
                    <FingerprintIcon />
                    {tr("复制问题指纹")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          }
        />
      </div>
      <ConsolePageContent className="issue-content">
        {mutation.error ? (
          <Alert variant="destructive">
            <TriangleAlertIcon />
            <AlertTitle>{tr("更新失败，已恢复原状态")}</AlertTitle>
            <AlertDescription>{tr("请确认权限与服务状态后重试。")}</AlertDescription>
          </Alert>
        ) : null}
        <div className="issue-layout" data-sidebar-collapsed={sidebarCollapsed || undefined}>
          <div className="issue-main">
            <ActiveTagFilters filters={filters} onFilter={onFilter} />
            {trendStrip}
            <section
              ref={eventCard}
              className="issue-panel issue-events"
              aria-labelledby="issue-events-title"
              style={loadingSample && reservedHeight ? { minHeight: reservedHeight } : undefined}
            >
              <EventNavigation
                event={event.data ?? pageEvents[sampleIndex]}
                loading={loadingSample}
                position={sampleIndex}
                pageSize={pageEvents.length}
                isLatest={isLatest}
                isOldest={isOldest}
                canNewer={canNewer}
                canOlder={canOlder}
                onLatest={navigation.latest}
                onOldest={navigation.oldest}
                onNewer={navigation.newer}
                onOlder={navigation.older}
                onCopyId={(id) => void copy(id, tr("事件 ID 已复制"))}
                onJumpSection={jumpToSection}
                allEvents={
                  <SamplesPanel
                    loading={samples.isLoading}
                    events={pageEvents}
                    issueTitle={issue.title}
                    selected={eventId}
                    onSelect={selectEvent}
                    hasPrevious={!samples.isFetching && Boolean(newerCursor)}
                    hasNext={!samples.isFetching && Boolean(olderCursor)}
                    onPrevious={() =>
                      newerCursor ? goToPage({ cursor: newerCursor, toward: "newer" }) : undefined
                    }
                    onNext={() => (olderCursor ? goToPage({ cursor: olderCursor }) : undefined)}
                  />
                }
              />
              {samples.error ? (
                <IssueDetailError
                  title={tr("无法加载事件样本")}
                  description={tr("可重试加载；问题影响与趋势仍然可用。")}
                  onRetry={() => void samples.refetch()}
                  compact
                />
              ) : null}
              {loadingSample && !event.data ? (
                <div role="status" aria-label={tr("加载中…")} className="grid gap-4 p-4">
                  <Skeleton className="h-5 w-4/5" />
                  <Skeleton className="h-5 w-1/3" />
                  <Skeleton className="h-48" />
                </div>
              ) : null}
              {event.error ? (
                <IssueDetailError
                  title={tr("事件详情暂不可用")}
                  description={tr("Issue 聚合数据仍然可用；可切换其他事件或稍后重试。")}
                  onRetry={() => void event.refetch()}
                  compact
                />
              ) : null}
              {!samples.isLoading && !samples.error && !pageEvents.length ? (
                <div className="p-4 text-sm text-base-content/70" role="status">
                  <p className="font-medium text-base-content">
                    {issue.events > 0
                      ? tr("历史统计仍可用，原始事件现场不可用")
                      : tr("当前筛选下没有可查看的原始事件")}
                  </p>
                  <p className="mt-2">
                    {issue.events > 0
                      ? tr(
                          "当前范围的历史聚合记录了 {0} 次错误。",
                          issue.events.toLocaleString(formatLocale),
                        )
                      : ""}
                    {tr(
                      "原始事件与聚合统计的保留时间可能不同；也可能没有符合当前筛选的现场。请调整时间或筛选条件，历史统计并不保证原始现场仍在保留期内。",
                    )}
                  </p>
                </div>
              ) : null}
              {event.data ? (
                <EventSections
                  key={event.data.eventId}
                  event={event.data}
                  sdkPlatform={project.sdkPlatform}
                  filters={filters}
                  onFilter={onFilter}
                  openSections={openSections}
                  onToggleSection={(id) => setSectionOpen(id, !openSections[id])}
                />
              ) : null}
            </section>
          </div>
          <aside id="issue-sidebar" className="issue-sidebar" aria-label={tr("问题信息")}>
            <SidebarItem label={tr("首次发生")}>
              <time dateTime={issue.firstSeenAt} title={formatAbsoluteTime(issue.firstSeenAt)}>
                {formatRelativeTime(issue.firstSeenAt)}
              </time>
            </SidebarItem>
            <SidebarItem label={tr("影响会话")}>
              <span title={tr("当前时间与筛选范围内去重")}>
                {issue.sessions.toLocaleString(formatLocale)}
              </span>
            </SidebarItem>
            {releases.length ? (
              <SidebarItem label={tr("受影响版本")}>
                <ul className="issue-sidebar__releases" aria-label={tr("受影响版本")}>
                  {releases.slice(0, 3).map((item) => {
                    const active = filters.release === item.value;
                    const share = (item.events / releaseTotal) * 100;
                    return (
                      <li key={item.value}>
                        <button
                          type="button"
                          className="issue-sidebar__release-btn"
                          aria-pressed={active}
                          data-active={active || undefined}
                          title={
                            active
                              ? tr("取消版本筛选：{0}", item.value)
                              : tr("筛选版本：{0}", item.value)
                          }
                          onClick={() => onFilter("release", active ? undefined : item.value)}
                        >
                          <i aria-hidden="true" style={{ width: `${share}%` }} />
                          <code>{item.value}</code>
                          <span>{share > 0 && share < 1 ? "<1" : Math.round(share)}%</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {releases.length > 3 ? (
                  <small>
                    {tr("共")} {releases.length}
                    {tr(" 个版本受影响")}
                  </small>
                ) : null}
              </SidebarItem>
            ) : null}
            {event.data?.sessionId ? (
              <SidebarItem label={tr("所属会话")}>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    className="issue-sidebar__session-link link link-hover"
                    href={sessionEventHref(
                      project.id,
                      event.data.sessionId,
                      event.data.timestamp,
                      event.data.eventId,
                    )}
                    title={`${tr("查看该事件完整会话轨迹")} · ${event.data.sessionId}`}
                  >
                    <code>{event.data.sessionId.replaceAll("-", "").slice(0, 12)}</code>
                    <ArrowUpRightIcon aria-hidden="true" />
                  </a>
                  {event.data.hasReplay ? (
                    <a
                      className="badge badge-soft badge-primary gap-1 no-underline hover:opacity-90"
                      href={sessionEventHref(
                        project.id,
                        event.data.sessionId,
                        event.data.timestamp,
                        event.data.eventId,
                        { replay: true },
                      )}
                      title={tr("跳转到会话详情并回放报错现场")}
                    >
                      {tr("查看回放")}
                    </a>
                  ) : null}
                </div>
              </SidebarItem>
            ) : null}
            {event.data ? (
              <SampleTags
                key={event.data.eventId}
                event={event.data}
                filters={filters}
                onFilter={onFilter}
              />
            ) : null}
            {issue.assigneeUserId ? (
              <SidebarItem label={tr("负责人")}>
                {canChange ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        className="min-w-0 w-fit max-w-full"
                        aria-label={tr(
                          "{0}，更换负责人",
                          assignee?.displayName || assignee?.email || tr("已分配成员"),
                        )}
                      >
                        {assigneeLabel}
                        <ChevronDownIcon />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="issue-assignment-menu" collisionPadding={8}>
                      {assignmentOptions}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  assigneeLabel
                )}
              </SidebarItem>
            ) : null}
            <SidebarItem label={tr("问题指纹")}>
              <button
                type="button"
                className="issue-sidebar__fingerprint-btn"
                title={`${tr("相同指纹的错误聚合为这个问题（v")}${issue.fingerprintVersion}${tr("）")}\n${tr("点击复制：{0}", issue.fingerprint)}`}
                onClick={() => void copy(issue.fingerprint, tr("指纹已复制"))}
              >
                <code className="issue-sidebar__fingerprint">
                  {issue.fingerprint.length > 20
                    ? `${issue.fingerprint.slice(0, 12)}…${issue.fingerprint.slice(-6)}`
                    : issue.fingerprint}
                </code>
                <CopyIcon aria-hidden="true" />
              </button>
            </SidebarItem>
          </aside>
        </div>
      </ConsolePageContent>
    </ConsolePage>
  );
}

function SidebarItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="issue-sidebar__item">
      <h2>{label}</h2>
      <div>{children}</div>
    </section>
  );
}

const SAMPLE_TAG_LIMIT = 5;

function SampleTags({
  event,
  filters,
  onFilter,
}: {
  event: EventDetail;
  filters: IssueFilters;
  onFilter: (key: TagFilterKey, value?: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const tags = sampleTags(event);
  if (!tags.length) return null;
  const selected = activeTags(filters);
  return (
    <SidebarItem label={tr("当前样本标签")}>
      <dl className="issue-sample-tags">
        {(expanded ? tags : tags.slice(0, SAMPLE_TAG_LIMIT)).map(([key, value]) => {
          const name = key.slice(4);
          const field = `attributes.tag.${name}` as const;
          const active = selected.get(field) === value;
          return (
            <div key={key}>
              <dt title={name}>{name}</dt>
              <dd>
                <button
                  type="button"
                  title={value}
                  aria-pressed={active}
                  aria-label={
                    active ? tr("取消筛选 {0}：{1}", name, value) : tr("筛选 {0}：{1}", name, value)
                  }
                  onClick={() => onFilter(field, active ? undefined : value)}
                >
                  {value}
                </button>
              </dd>
            </div>
          );
        })}
      </dl>
      {tags.length > SAMPLE_TAG_LIMIT ? (
        <button
          type="button"
          className="issue-sample-tags-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? tr("收起标签") : tr("查看全部 {0} 个标签", tags.length)}
          <ChevronDownIcon aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
    </SidebarItem>
  );
}

/** Applied tag filters as removable tokens, so a narrowed page never looks like the whole Issue. */
function ActiveTagFilters({
  filters,
  onFilter,
}: {
  filters: IssueFilters;
  onFilter: (key: TagFilterKey, value?: string) => void;
}) {
  const active = Array.from(activeTags(filters));
  if (!active.length) return null;
  return (
    <div className="issue-active-filters" aria-label={tr("已应用的标签筛选")}>
      <span>{tr("只看")}</span>
      {active.map(([key, value]) => (
        <Badge key={key} variant="secondary" className="issue-active-filter">
          <span title={value}>
            {tagTitle(key)}
            {tr("：")}
            {tagValueLabel(key, value)}
          </span>
          <button
            type="button"
            aria-label={tr("移除筛选：{0}", tagTitle(key))}
            onClick={() => onFilter(key, undefined)}
          >
            <XIcon />
          </button>
        </Badge>
      ))}
    </div>
  );
}

const eventSectionLinks = [
  ["event-stack", tr("堆栈追踪")],
  ["event-replay", tr("会话回放")],
  ["event-breadcrumbs", tr("行为时间线")],
  ["event-requests", tr("相关请求")],
  ["event-tags", tr("标签与上下文")],
] as const;

type EventSectionId = (typeof eventSectionLinks)[number][0];

/** Header of the events card: Sentry's "Events in this issue" with stepping and the event list. */
function EventNavigation({
  event,
  loading,
  position,
  pageSize,
  isLatest,
  isOldest,
  canNewer,
  canOlder,
  onLatest,
  onOldest,
  onNewer,
  onOlder,
  onCopyId,
  onJumpSection,
  allEvents,
}: {
  event?: EventDetail;
  loading: boolean;
  position: number;
  pageSize: number;
  isLatest: boolean;
  isOldest: boolean;
  canNewer: boolean;
  canOlder: boolean;
  onLatest: () => void;
  onOldest: () => void;
  onNewer: () => void;
  onOlder: () => void;
  onCopyId: (eventId: string) => void;
  onJumpSection: (id: EventSectionId) => void;
  allEvents: React.ReactNode;
}) {
  const [jumpOpen, setJumpOpen] = useState(false);
  return (
    <header className="issue-events__header">
      <h2 id="issue-events-title" className="sr-only">
        {tr("本问题的事件")}
      </h2>
      <div className="issue-event-bar__current">
        {event ? (
          <>
            <button
              type="button"
              className="issue-event-bar__id"
              title={tr("复制事件 ID")}
              onClick={() => onCopyId(event.eventId)}
            >
              <code>{event.eventId.replaceAll("-", "").slice(0, 12)}</code>
              <CopyIcon aria-hidden="true" />
            </button>
            <time dateTime={event.timestamp} title={formatAbsoluteTime(event.timestamp)}>
              {formatRelativeTime(event.timestamp)}
            </time>
            {repeatLabel(event.repeatCount) ? (
              <Badge variant="secondary" title={tr("该事件汇总了合并窗口内同一错误的重复发生")}>
                {repeatLabel(event.repeatCount)}
              </Badge>
            ) : null}
          </>
        ) : loading ? (
          <span className="issue-event-bar__count">{tr("加载中…")}</span>
        ) : (
          <span>{tr("本问题的事件")}</span>
        )}
      </div>
      <nav className="issue-events__nav" aria-label={tr("事件导航")}>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={tr("较新的事件")}
          title={tr("较新的事件 (K)")}
          disabled={!canNewer}
          onClick={onNewer}
        >
          <ChevronLeftIcon />
        </Button>
        {position >= 0 && pageSize > 1 ? (
          <span
            className="issue-event-bar__count"
            aria-live="polite"
            title={tr("本页第 {0} / {1} 个", position + 1, pageSize)}
          >
            <span className="sr-only">{tr("本页第 {0} / {1} 个", position + 1, pageSize)}</span>
            <span aria-hidden="true">
              {position + 1} / {pageSize}
            </span>
          </span>
        ) : null}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={tr("较早的事件")}
          title={tr("较早的事件 (J)")}
          disabled={!canOlder}
          onClick={onOlder}
        >
          <ChevronRightIcon />
        </Button>
        {/* The end already shown reads as plain text rather than a pressed button. */}
        <button
          type="button"
          className="issue-events__jump"
          aria-current={isLatest ? true : undefined}
          disabled={isLatest || (!pageSize && !canNewer)}
          onClick={onLatest}
        >
          {tr("最新")}
        </button>
        <button
          type="button"
          className="issue-events__jump"
          aria-current={isOldest ? true : undefined}
          disabled={isOldest || (!pageSize && !canOlder)}
          onClick={onOldest}
        >
          {tr("最早")}
        </button>
        <Sheet>
          <SheetTrigger asChild>
            <button type="button" className="issue-events__jump" disabled={!pageSize}>
              {tr("全部事件")}
            </button>
          </SheetTrigger>
          <SheetContent className="issue-events-sheet data-[side=right]:w-[min(1120px,94vw)] data-[side=right]:sm:max-w-none">
            <SheetHeader>
              <SheetTitle>{tr("全部事件")}</SheetTitle>
              <SheetDescription>
                {tr("当前时间与筛选范围内的事件，最新的在最上方。")}
              </SheetDescription>
            </SheetHeader>
            {allEvents}
          </SheetContent>
        </Sheet>
      </nav>
      <Popover open={jumpOpen} onOpenChange={setJumpOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={tr("跳转到")}
            title={tr("跳转到")}
            className="issue-events__jump issue-events__sections inline-flex items-center gap-1"
            disabled={loading || !event}
          >
            <span>{tr("跳转到")}</span>
            <ChevronDownIcon className="size-3.5" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="issue-event-bar__links" aria-label={tr("跳转到")}>
          {event &&
            eventSectionLinks
              .filter(
                ([id]) => id !== "event-replay" || Boolean(event.hasReplay && event.sessionId),
              )
              .map(([id, label]) => {
                const count =
                  id === "event-requests"
                    ? event.relatedApis.length
                    : id === "event-tags"
                      ? eventFacts(event).length
                      : 0;
                return (
                  <a
                    key={id}
                    href={`#${id}`}
                    onClick={(clickEvent) => {
                      clickEvent.preventDefault();
                      setJumpOpen(false);
                      onJumpSection(id);
                    }}
                  >
                    {label}
                    {count > 0 ? <span className="issue-event-bar__badge">{count}</span> : null}
                  </a>
                );
              })}
        </PopoverContent>
      </Popover>
    </header>
  );
}

/** The selected event: a client summary row, then Sentry-ordered foldable sections. */
function EventSections({
  event,
  sdkPlatform,
  filters,
  onFilter,
  openSections,
  onToggleSection,
}: {
  event: EventDetail;
  sdkPlatform?: SDKPlatform;
  filters: IssueFilters;
  onFilter: (key: TagFilterKey, value?: string) => void;
  openSections: Record<EventSectionId, boolean>;
  onToggleSection: (id: EventSectionId) => void;
}) {
  const mobile = isNativeSDKPlatform(sdkPlatform);
  const facts = eventFacts(event, { mobile });
  const diagnosis =
    sdkPlatform === "react-native" ? nativeDiagnosis(event.errorMechanism) : undefined;
  return (
    <div className="issue-event">
      <EventClientRow event={event} filters={filters} onFilter={onFilter} />
      {diagnosis && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="badge badge-soft badge-error">
            {diagnosis === "crash" ? (locale === "zh" ? "原生崩溃" : "Native crash") : diagnosis}
          </span>
          <code>{event.errorMechanism}</code>
          {diagnosis === "OOM" && (
            <span>{locale === "zh" ? "已确认内存耗尽" : "Confirmed out of memory"}</span>
          )}
        </div>
      )}
      <StackTrace
        event={event}
        sdkPlatform={sdkPlatform}
        renderSection={(actions, body) => (
          <EventSection
            id="event-stack"
            title={tr("堆栈追踪")}
            open={openSections["event-stack"]}
            onToggle={() => onToggleSection("event-stack")}
            action={actions}
          >
            {body}
          </EventSection>
        )}
      />
      {event.hasReplay && event.sessionId ? (
        <EventSection
          id="event-replay"
          title={tr("会话回放")}
          description={tr("报错发生前后的脱敏页面回放，默认定位到报错前 3 秒。")}
          open={openSections["event-replay"]}
          onToggle={() => onToggleSection("event-replay")}
          action={
            <a
              className="btn btn-ghost btn-xs gap-1 font-normal"
              href={sessionEventHref(
                event.projectId,
                event.sessionId,
                event.timestamp,
                event.eventId,
                { replay: true },
              )}
            >
              {tr("在会话详情中查看")}
              <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
            </a>
          }
        >
          <SessionReplayPanel
            projectId={event.projectId}
            sessionId={event.sessionId}
            initialSeekEpochMs={Date.parse(event.timestamp) - 3_000}
            markers={[
              ...(Number.isFinite(Date.parse(event.timestamp))
                ? [
                    {
                      timestampMs: Date.parse(event.timestamp),
                      kind: "error" as const,
                      label: event.errorMessage || event.errorType,
                    },
                  ]
                : []),
              ...event.relatedApis
                .filter((api) => Boolean(api.failure) || api.status === 0 || api.status >= 400)
                .map((api) => ({
                  timestampMs: Date.parse(api.timestamp),
                  kind: "api_failure" as const,
                  label: `${api.method} ${api.url}`,
                }))
                .filter((m) => Number.isFinite(m.timestampMs)),
            ]}
          />
        </EventSection>
      ) : null}
      <EventSection
        id="event-breadcrumbs"
        title={tr("行为时间线")}
        description={tr("错误前 15 分钟到后 5 分钟，同一会话中的页面、操作、请求与错误。")}
        open={openSections["event-breadcrumbs"]}
        onToggle={() => onToggleSection("event-breadcrumbs")}
      >
        <EventBreadcrumbs event={event} native={Boolean(diagnosis)} />
      </EventSection>
      <EventSection
        id="event-requests"
        title={tr("相关请求 · {0}", event.relatedApis.length)}
        open={openSections["event-requests"]}
        onToggle={() => onToggleSection("event-requests")}
      >
        <EventRelatedApis event={event} />
      </EventSection>
      <EventSection
        id="event-tags"
        title={tr("标签与上下文 · {0}", facts.length)}
        open={openSections["event-tags"]}
        onToggle={() => onToggleSection("event-tags")}
      >
        <FactGrid facts={facts} label={tr("事件标签与上下文")} />
      </EventSection>
    </div>
  );
}

/** Who and where, at a glance: Sentry's highlight row of user, browser, system and more. */
function EventClientRow({
  event,
  filters,
  onFilter,
}: {
  event: EventDetail;
  filters: IssueFilters;
  onFilter: (key: TagFilterKey, value?: string) => void;
}) {
  const items: {
    key: string;
    icon: React.ReactNode;
    label: string;
    detail?: string;
    filterKey?: TagFilterKey;
    rawValue?: string;
  }[] = [];
  if (event.visitorId)
    items.push({
      key: "visitor",
      icon: <UserRoundIcon aria-hidden="true" />,
      label: tr("匿名访客"),
      detail: event.visitorId.slice(0, 8),
    });
  if (event.browser)
    items.push({
      key: "browser",
      icon: <BrowserBrandIcon browser={event.browser} />,
      label: event.browser,
      detail: event.browserVersion,
      filterKey: "browser",
      rawValue: event.browser,
    });
  if (event.os)
    items.push({
      key: "os",
      icon: <OsBrandIcon os={event.os} />,
      label: event.os,
      detail: event.osVersion,
      filterKey: "os",
      rawValue: event.os,
    });
  if (event.device?.model)
    items.push({
      key: "device",
      icon: <DeviceTypeIcon deviceType={event.deviceType ?? "mobile"} />,
      label: event.device.model,
      detail: event.deviceType ? deviceLabel(event.deviceType) : undefined,
      filterKey: "attributes.device.model",
      rawValue: event.device.model,
    });
  else if (event.deviceType)
    items.push({
      key: "device",
      icon: <DeviceTypeIcon deviceType={event.deviceType} />,
      label: deviceLabel(event.deviceType),
      filterKey: "deviceType",
      rawValue: event.deviceType,
    });
  if (event.country)
    items.push({
      key: "country",
      icon: <GlobeIcon aria-hidden="true" />,
      label: countryLabel(event.country),
      filterKey: "country",
      rawValue: event.country,
    });
  if (event.release)
    items.push({
      key: "release",
      icon: <TagIcon aria-hidden="true" />,
      label: event.release,
      detail: [event.dist, event.environment].filter(Boolean).join(" · "),
      filterKey: "release",
      rawValue: event.release,
    });
  items.push({
    key: "page",
    icon: <FileIcon aria-hidden="true" />,
    label: event.route || event.pageUrl,
  });
  const selected = activeTags(filters);
  return (
    <ul className="issue-event-client" aria-label={tr("事件关键信息")}>
      {items.map((item) => {
        const displayTitle = [item.label, item.detail].filter(Boolean).join(" ");
        if (item.filterKey && item.rawValue) {
          const active = selected.get(item.filterKey) === item.rawValue;
          return (
            <li key={item.key}>
              <button
                type="button"
                className="issue-event-client__filter"
                aria-pressed={active}
                data-active={active || undefined}
                title={
                  active
                    ? tr("取消筛选 {0}：{1}", tagTitle(item.filterKey), displayTitle)
                    : tr("筛选 {0}：{1}", tagTitle(item.filterKey), displayTitle)
                }
                onClick={() => onFilter(item.filterKey!, active ? undefined : item.rawValue)}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.detail ? <small>{item.detail}</small> : null}
              </button>
            </li>
          );
        }
        return (
          <li key={item.key} title={displayTitle}>
            {item.icon}
            <span>{item.label}</span>
            {item.detail ? <small>{item.detail}</small> : null}
          </li>
        );
      })}
    </ul>
  );
}

function EventSection({
  id,
  title,
  description,
  action,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="issue-event-section" aria-labelledby={`${id}-title`}>
      <header className="issue-event-section__header">
        <h3 id={`${id}-title`}>{title}</h3>
        <div className="issue-event-section__actions">
          {open ? action : null}
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-expanded={open}
            aria-controls={`${id}-body`}
            aria-label={open ? tr("收起{0}", title) : tr("展开{0}", title)}
            onClick={onToggle}
          >
            <ChevronDownIcon className="issue-event-section__chevron" />
          </Button>
        </div>
      </header>
      {open ? (
        <div id={`${id}-body`} className="issue-event-section__body">
          {description ? <p className="issue-event-section__description">{description}</p> : null}
          {children}
        </div>
      ) : null}
    </section>
  );
}

function SamplesPanel({
  loading,
  events,
  issueTitle,
  selected,
  onSelect,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
}: {
  loading: boolean;
  events: Awaited<ReturnType<typeof getIssueEvents>>["events"];
  issueTitle: string;
  selected?: string;
  onSelect: (id: string) => void;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
}) {
  return (
    <div className="issue-samples">
      <div className="issue-events-table" role="table" aria-label={tr("事件列表")}>
        <div className="issue-events-table__head" role="row">
          <span role="columnheader">{tr("时间")}</span>
          <span role="columnheader">{tr("事件 ID")}</span>
          <span role="columnheader">{tr("页面")}</span>
          <span role="columnheader">{tr("版本")}</span>
          <span role="columnheader">{tr("浏览器")}</span>
          <span role="columnheader">{tr("系统")}</span>
          <span role="columnheader">{tr("设备 / 地区")}</span>
          <span role="columnheader">{tr("处理")}</span>
        </div>
        <div className="issue-events-table__body" role="rowgroup">
          {events.map((item) => {
            const message =
              item.errorMessage && item.errorMessage !== issueTitle ? item.errorMessage : "";
            return (
              <SheetClose asChild key={item.eventId}>
                <button
                  type="button"
                  role="row"
                  className="issue-events-table__row"
                  aria-current={selected === item.eventId || undefined}
                  onClick={() => onSelect(item.eventId)}
                >
                  <span role="cell" className="issue-events-table__time">
                    <time dateTime={item.timestamp}>{formatRelativeTime(item.timestamp)}</time>
                    <small>{formatAbsoluteTime(item.timestamp)}</small>
                  </span>
                  <span role="cell">
                    <code>{item.eventId.replaceAll("-", "").slice(0, 12)}</code>
                  </span>
                  <span role="cell" className="issue-events-table__page" title={item.pageUrl}>
                    <code>{item.route || item.pageUrl}</code>
                    {message ? <small title={message}>{message}</small> : null}
                  </span>
                  <span role="cell">
                    {item.release || "—"}
                    <small>{item.environment}</small>
                  </span>
                  <span role="cell" className="issue-events-table__client">
                    {item.browser ? <BrowserBrandIcon browser={item.browser} /> : null}
                    <span>
                      {item.browser || tr("未知")}
                      <small>{item.browserVersion}</small>
                    </span>
                  </span>
                  <span role="cell" className="issue-events-table__client">
                    {item.os ? <OsBrandIcon os={item.os} /> : null}
                    <span>
                      {item.os || tr("未知")}
                      <small>{item.osVersion}</small>
                    </span>
                  </span>
                  <span role="cell">
                    {item.deviceType ? deviceLabel(item.deviceType) : tr("未知")}
                    <small>{item.country ? countryLabel(item.country) : ""}</small>
                  </span>
                  <span role="cell">
                    <Badge variant={item.handled ? "outline" : "destructive"}>
                      {item.handled ? tr("已捕获") : tr("未捕获")}
                    </Badge>
                    <small>{repeatLabel(item.repeatCount)}</small>
                  </span>
                </button>
              </SheetClose>
            );
          })}
          {loading ? <p className="issue-empty-copy">{tr("正在加载事件…")}</p> : null}
          {!loading && !events.length ? (
            <p className="issue-empty-copy">{tr("没有可用事件。")}</p>
          ) : null}
        </div>
      </div>
      <footer>
        <span>
          {tr("本页")} {events.length}
          {tr(" 个事件")}
        </span>
        <div>
          <Button size="sm" variant="outline" disabled={!hasPrevious} onClick={onPrevious}>
            <ChevronLeftIcon />
            {tr("较新")}
          </Button>
          <Button size="sm" variant="outline" disabled={!hasNext} onClick={onNext}>
            {tr("较早")}
            <ChevronRightIcon />
          </Button>
        </div>
      </footer>
    </div>
  );
}

/** The Issue as the most recently loaded Issue list shows it, if that list holds it. */
function listedIssue(queryClient: QueryClient, projectId: string, fingerprint: string) {
  const lists = queryClient
    .getQueryCache()
    .findAll({ queryKey: ["issues", projectId] })
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
  for (const list of lists) {
    const issue = (list.state.data as IssuesResponse | undefined)?.issues.find(
      (item) => item.fingerprint === fingerprint,
    );
    if (issue) return issue;
  }
  return undefined;
}

function IssueDetailSkeleton() {
  const [sidebarCollapsed] = useState(readSidebarCollapsed);
  return (
    <ConsolePage width="fluid" className="issue-investigation" aria-label={tr("正在加载问题详情")}>
      <div className="flex min-w-0 flex-col gap-2">
        <Skeleton className="h-4 w-40" />
        <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-2.5">
            <Skeleton className="h-8 w-80 max-w-full" />
            <Skeleton className="h-4 w-[min(36rem,100%)]" />
            <div className="flex items-center gap-3">
              <Skeleton className="h-5 w-16" />
              <Skeleton className="h-4 w-28" />
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Skeleton className="h-9 w-24" />
            <Skeleton className="h-9 w-16" />
            <Skeleton className="h-9 w-36" />
            <Skeleton className="h-9 w-9" />
          </div>
        </div>
      </div>
      <ConsolePageContent className="issue-content">
        <div className="issue-layout" data-sidebar-collapsed={sidebarCollapsed || undefined}>
          <div className="issue-main">
            <Skeleton className="h-[164px] w-full rounded-2xl" />
            <Skeleton className="h-[460px] w-full rounded-2xl" />
          </div>
          <aside className="issue-sidebar" aria-hidden="true">
            {Array.from({ length: 5 }, (_, index) => (
              <div className="issue-sidebar__item" key={index}>
                <Skeleton className="mb-2 h-3.5 w-16" />
                <Skeleton className="mb-1.5 h-5 w-28" />
                <Skeleton className="h-3.5 w-36" />
              </div>
            ))}
          </aside>
        </div>
      </ConsolePageContent>
    </ConsolePage>
  );
}

function IssueDetailError({
  title,
  description,
  onRetry,
  compact = false,
}: {
  title: string;
  description: string;
  onRetry?: () => void;
  compact?: boolean;
}) {
  const alert = (
    <Alert variant="destructive" className={compact ? "my-0" : "my-8"}>
      <TriangleAlertIcon />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {description}
        {onRetry ? (
          <Button className="mt-3" size="sm" variant="outline" onClick={onRetry}>
            {tr("重试")}
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
  return compact ? alert : <ConsolePage width="wide">{alert}</ConsolePage>;
}
