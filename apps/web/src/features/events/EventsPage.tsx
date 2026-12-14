import { useLibrary } from "@/features/analytics/reports/useLibrary";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { sessionQueryOptions } from "@/lib/auth/session";

import { directoryView, type DirectoryView } from "@/features/analytics/reports/links";
import { MyReports } from "./ReportDirectory";
import { locale } from "@/i18n";
import { tr } from "@/i18n/events";
import { useMemo, useState, useEffect } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { ListTreeIcon } from "lucide-react";
import { AsyncError } from "@/components/ui/AsyncState";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ConsolePageTabs,
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
} from "@/components/layout/ConsolePage";
import { useBehaviorFilters } from "@/features/analytics/useBehaviorFilters";
import { getBehaviorAnalytics } from "@/lib/api/analytics";
import type { Project } from "@/lib/api/projects";
import { TIME_SERIES_MAX_POINTS } from "@/lib/charts/timeSeries";
import { HTTPError, RequestNotSentError } from "@/lib/auth/session";
import { useRouteProject } from "@/lib/projects/useRouteProject";
import { EventExplorer, EventFreshness } from "./EventExplorer";
import { rollupSplit, tooExpensive } from "./searchCost";

export function EventsPage() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const { project, isLoading, error, retry } = useRouteProject(projectId);
  if (isLoading) return <EventsSkeleton />;
  if (error)
    return (
      <ConsolePage width="fluid">
        <AsyncError
          error={error}
          title={tr("无法加载项目")}
          remediation={tr("请确认项目链接和访问权限，或稍后重试。")}
          onRetry={() => void retry()}
        />
      </ConsolePage>
    );
  if (!project)
    return (
      <EmptyState
        icon={ListTreeIcon}
        title={tr("尚未接入项目")}
        description={tr("创建项目并上报行为事件后，即可浏览事件目录。")}
      />
    );
  // Keyed so a project switch starts clean instead of dimming the previous project's figures.
  return <ProjectEvents key={project.id} project={project} />;
}

function ProjectEvents({ project }: { project: Project }) {
  const { filters, update } = useBehaviorFilters(project.id);
  const session = useQuery(sessionQueryOptions());
  const library = useLibrary(project.id, session.data?.userId);
  const { metadata, items: saved } = library;
  // Keep view=configured links working as a list filter on All events.
  const [view, setView] = useState<DirectoryView>(directoryView);
  const tab = view === "reports" ? "reports" : "all";
  useEffect(() => {
    const readView = () => setView(directoryView());
    window.addEventListener("popstate", readView);
    return () => window.removeEventListener("popstate", readView);
  }, []);
  const switchView = (next: DirectoryView) => {
    const url = new URL(window.location.href);
    if (next === "all") url.searchParams.delete("view");
    else url.searchParams.set("view", next);
    window.history.replaceState(window.history.state, "", url);
    setView(next);
  };

  const directory = {
    project: project.id,
    items: saved,
    view,
    setReportsOnly: (checked: boolean) => switchView(checked ? "configured" : "all"),
    metadata,
    days: (+filters.to - +filters.from) / 86400000,
  };
  const zh = locale === "zh";
  const tabs = [
    ["all", zh ? "全部事件" : "All events"],
    ["reports", zh ? "报表" : "Reports"],
  ] as const;
  // The shared point budget is part of the request, and so of the cache key, but not of the
  // page's URL: it is the Console's policy, not something a person chose. Measurements are
  // read in the event drawer; the page shows no breakdown of them, so an old link's
  // measurement= is not sent.
  const request = useMemo(
    () => ({
      ...filters,
      projection: "directory" as const,
      measurement: undefined,
      maxPoints: TIME_SERIES_MAX_POINTS,
    }),
    [filters],
  );
  const query = useQuery({
    queryKey: ["event-explorer", request],
    enabled: tab !== "reports",
    queryFn: ({ signal }) => getBehaviorAnalytics(request, signal),
    // Changing a filter keeps the previous figures on screen, dimmed, instead of blanking
    // the whole page to a skeleton on every click.
    placeholderData: keepPreviousData,
  });
  const counts = {
    all: query.data?.catalog.length,
    reports: saved.length,
  };
  const failure = query.error && describeEventQueryError(query.error, filters.q);
  const split = tooExpensive(query.error) ? rollupSplit(filters.q) : undefined;
  return (
    <ConsolePage width="fluid">
      <ConsolePageHeader
        title={tr("事件")}
        titleAside={
          tab !== "reports" && query.data && (query.isFetching || !query.data.freshness.stale) ? (
            <span className="text-xs font-normal text-muted-foreground">
              {query.isFetching ? (
                tr("正在更新…")
              ) : (
                <EventFreshness freshness={query.data.freshness} />
              )}
            </span>
          ) : null
        }
      />
      <ConsolePageTabs>
        <Tabs
          value={tab}
          className="overflow-x-auto"
          onValueChange={(v) => switchView(v as DirectoryView)}
        >
          <TabsList variant="line" aria-label={zh ? "事件视图" : "Event views"}>
            {tabs.map(([id, name]) => (
              <TabsTrigger key={id} value={id} aria-controls={undefined}>
                {name}
                {counts[id] != null && (
                  <span className="text-xs text-base-content/60 tabular-nums">{counts[id]}</span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </ConsolePageTabs>
      {library.error && (
        <button className="btn btn-sm" onClick={() => void library.retry()}>
          {zh ? "报表加载失败，重试" : "Retry loading reports"}
        </button>
      )}
      {tab === "reports" ? (
        <MyReports directory={directory} onBrowse={() => switchView("all")} library={library} />
      ) : (
        <ConsolePageContent className="grid gap-6">
          {filters.q && (
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="shrink-0 text-base-content/65">
                {zh ? "统计筛选" : "Metric filter"}
              </span>
              <code className="truncate" title={filters.q}>
                {filters.q}
              </code>
              <Button variant="outline" size="sm" onClick={() => update({ q: undefined })}>
                {zh ? "清除" : "Clear"}
              </Button>
            </div>
          )}
          {query.isLoading ? <EventsSkeleton compact /> : null}
          {failure ? (
            <AsyncError
              error={query.error}
              title={failure.title}
              remediation={failure.remediation}
              onRetry={() => void query.refetch()}
              action={
                split && split.dimension !== filters.dimension ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => update({ dimension: split.dimension })}
                  >
                    {tr("改为")}
                    {split.label}
                  </Button>
                ) : undefined
              }
            />
          ) : null}
          {query.data ? (
            <EventExplorer
              directory={directory}
              onClearFilters={() =>
                update({
                  q: undefined,
                  eventKind: undefined,
                  eventName: undefined,
                  measurement: undefined,
                })
              }
              data={query.data}
              filters={filters}
              isFetching={query.isFetching}
              onSelectEvent={(eventKind, eventName) => update({ eventKind, eventName })}
            />
          ) : null}
        </ConsolePageContent>
      )}
    </ConsolePage>
  );
}

function describeEventQueryError(error: Error, search?: string) {
  if (error instanceof RequestNotSentError) {
    return {
      title: tr("事件请求未送达"),
      remediation: tr("浏览器没有把事件查询发送到 OpenRUM，筛选已保留。"),
    };
  }
  if (error instanceof HTTPError) {
    switch (error.code) {
      case "QUERY_TOO_EXPENSIVE":
        return {
          title: search ? tr("这个搜索的范围太大") : tr("事件查询超出处理限制"),
          remediation: search
            ? tr(
                "请缩短时间范围或选择一个事件。只搜索国家、设备、浏览器或单个属性时，也可尝试按相同字段拆分。",
              )
            : tr("请缩短时间范围或改用内置维度拆分。"),
        };
      case "INVALID_SEARCH":
        return {
          title: tr("事件搜索条件无效"),
          remediation: tr("请修改搜索框中标出的条件后重新查询。"),
        };
      case "VALIDATION_ERROR":
        return {
          title: tr("事件筛选条件无效"),
          remediation: tr("请检查时间范围和其他筛选条件后重新查询。"),
        };
      case "INVALID_API_RESPONSE":
        return { title: tr("事件数据响应无法识别"), remediation: tr("请重新加载事件数据。") };
      case "QUERY_UNAVAILABLE":
        return { title: tr("事件查询暂不可用"), remediation: tr("请稍后重试。") };
    }
    return {
      title: tr("事件请求失败"),
      remediation: tr("服务端返回 HTTP {0}。请重试。", error.status),
    };
  }
  return { title: tr("事件页面出错"), remediation: tr("事件查询没有发出，筛选已保留。") };
}

function EventsSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={compact ? "grid gap-4 lg:grid-cols-[20rem_1fr]" : "behavior-page"}
      aria-label={tr("正在加载事件探索")}
    >
      <Skeleton className="h-24" />
      <Skeleton className="h-96" />
    </div>
  );
}
