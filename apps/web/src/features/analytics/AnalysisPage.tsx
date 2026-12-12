import { tr } from "@/i18n/analytics";
import { formatLocale } from "@/i18n";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { ChartNoAxesCombinedIcon, TriangleAlertIcon } from "lucide-react";
import {
  ConsoleFilterBar,
  ConsolePage,
  ConsolePageHeader,
  ConsolePageTabs,
} from "@/components/layout/ConsolePage";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AsyncError } from "@/components/ui/AsyncState";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getBehaviorAnalytics } from "@/lib/api/analytics";
import type { Project } from "@/lib/api/projects";
import { BehaviorControls } from "./BehaviorControls";
import { BehaviorMetric } from "./BehaviorMetric";
import { PlotChart } from "@/components/charts/PlotChart";
import { TIME_SERIES_MAX_POINTS } from "@/lib/charts/timeSeries";
import { useRouteProject } from "@/lib/projects/useRouteProject";
import { behaviorTrendPlot } from "./plotData";
import { AnalysisTabs } from "./AnalysisTabs";
import {
  dimensionLabel,
  displayDimension,
  formatCompact,
  formatPercent,
  formatRelative,
} from "./format";
import { eventLabel } from "./labels";
import { useBehaviorFilters } from "./useBehaviorFilters";

export function AnalysisPage() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const { project, isLoading, error, retry } = useRouteProject(projectId);
  if (isLoading) return <AnalysisSkeleton />;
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
  if (!project) {
    return (
      <EmptyState
        icon={ChartNoAxesCombinedIcon}
        title={tr("尚未接入项目")}
        description={tr("创建项目并接入 SDK 后，即可分析真实用户行为。")}
      />
    );
  }
  return <ProjectAnalysis project={project} />;
}

function ProjectAnalysis({ project }: { project: Project }) {
  const { filters, update } = useBehaviorFilters(project.id);
  const query = useQuery({
    queryKey: ["behavior-analysis", filters, TIME_SERIES_MAX_POINTS],
    queryFn: ({ signal }) =>
      getBehaviorAnalytics({ ...filters, maxPoints: TIME_SERIES_MAX_POINTS }, signal),
  });
  const data = query.data;
  return (
    <ConsolePage width="fluid">
      <ConsolePageHeader
        title={tr("用户行为分析")}
        description={tr("查看访问、用户与会话趋势，并按维度对比差异。")}
      />
      <ConsolePageTabs>
        <AnalysisTabs projectId={project.id} active="events" />
      </ConsolePageTabs>
      <ConsoleFilterBar
        primary={<BehaviorControls filters={filters} data={data} onChange={update} />}
      />
      {query.isLoading ? <AnalysisSkeleton compact /> : null}
      {query.error ? (
        <AsyncError
          error={query.error}
          title={tr("行为分析加载失败")}
          remediation={tr("筛选已保留；请缩短时间范围、改用内置维度或增加事件筛选。")}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {data && data.totals.events > 0 ? (
        <>
          {data.freshness.stale ? (
            <Alert variant="warning" role="status">
              <TriangleAlertIcon aria-hidden="true" />
              <AlertDescription>
                {freshnessLabel(data.freshness)}
                {tr("，可能不是最新。")}
              </AlertDescription>
            </Alert>
          ) : null}
          <div className="behavior-freshness">
            {freshnessLabel(data.freshness)}
            <span>{tr("统计为近似去重，采样估算已单独标记")}</span>
          </div>
          <section className="behavior-kpis" aria-label={tr("行为核心指标")}>
            <BehaviorMetric
              label={tr("事件")}
              value={formatCompact(data.totals.events)}
              note={tr("{0} 个采集样本", data.sampleCount.toLocaleString(formatLocale))}
            />
            {Math.abs(data.totals.estimated - data.totals.events) > 0.5 ? (
              <BehaviorMetric
                label={tr("估算事件")}
                value={formatCompact(data.totals.estimated)}
                note={tr("按事件采样率还原")}
              />
            ) : null}
            <BehaviorMetric
              label={tr("用户")}
              value={formatCompact(data.totals.uniqueUsers)}
              note={tr("匿名用户近似去重")}
            />
            <BehaviorMetric
              label={tr("会话")}
              value={formatCompact(data.totals.uniqueSessions)}
              note={tr("会话 ID 近似去重")}
            />
          </section>
          <section
            className="behavior-panel behavior-panel--chart"
            aria-labelledby="behavior-trend-title"
          >
            <div className="behavior-panel__header">
              <div>
                <h2 id="behavior-trend-title">{tr("事件趋势")}</h2>
                <p>{tr("事件量与唯一用户随时间的变化。")}</p>
              </div>
              <span>{intervalLabel(data.interval)}</span>
            </div>
            <PlotChart data={behaviorTrendPlot(data)} view="area" title={tr("事件趋势")} />
          </section>
          <div className="behavior-grid">
            <BreakdownTable data={data} />
            <EventTable
              data={data}
              onSelect={(kind, name) => update({ eventKind: kind, eventName: name })}
            />
          </div>
          {data.measurements.length > 0 ? (
            <MeasurementTable
              data={data}
              selected={filters.measurement}
              onSelect={(name) => update({ measurement: name })}
            />
          ) : null}
        </>
      ) : null}
      {data && data.totals.events === 0 ? (
        <div className="behavior-panel">
          <EmptyState
            icon={ChartNoAxesCombinedIcon}
            title={tr("当前范围没有行为数据")}
            description={tr("确认已启用页面与点击采集，或清除事件筛选后重试。")}
          />
        </div>
      ) : null}
    </ConsolePage>
  );
}

function BreakdownTable({ data }: { data: Awaited<ReturnType<typeof getBehaviorAnalytics>> }) {
  return (
    <section className="behavior-panel" aria-labelledby="breakdown-title">
      <div className="behavior-panel__header">
        <div>
          <h2 id="breakdown-title">
            {dimensionLabel(data.dimension)}
            {tr("分布")}
          </h2>
          <p>
            {tr("按事件量排序的前")} {data.rowLimit}
            {tr(" 个值。")}
          </p>
        </div>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{dimensionLabel(data.dimension)}</TableHead>
            <TableHead>{tr("事件")}</TableHead>
            <TableHead>{tr("用户")}</TableHead>
            <TableHead>{tr("占比")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.breakdown.slice(0, 12).map((item) => (
            <TableRow key={item.value}>
              <TableCell>
                <strong>{displayDimension(item.value, data.dimension)}</strong>
              </TableCell>
              <TableCell>{item.metric.events.toLocaleString(formatLocale)}</TableCell>
              <TableCell>{item.metric.uniqueUsers.toLocaleString(formatLocale)}</TableCell>
              <TableCell>{formatPercent(item.metric.events, data.totals.events)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function EventTable({
  data,
  onSelect,
}: {
  data: Awaited<ReturnType<typeof getBehaviorAnalytics>>;
  onSelect: (kind: "page_view" | "navigation" | "click" | "custom", name: string) => void;
}) {
  return (
    <section className="behavior-panel" aria-labelledby="top-events-title">
      <div className="behavior-panel__header">
        <div>
          <h2 id="top-events-title">{tr("热门事件")}</h2>
          <p>{tr("点击事件可继续查看对应趋势。")}</p>
        </div>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{tr("事件")}</TableHead>
            <TableHead>{tr("类型")}</TableHead>
            <TableHead>{tr("次数")}</TableHead>
            <TableHead>{tr("用户")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.catalog.slice(0, 12).map((event) => (
            <TableRow
              key={`${event.kind}:${event.name}`}
              tabIndex={0}
              className="cursor-pointer"
              onClick={() => onSelect(event.kind as Parameters<typeof onSelect>[0], event.name)}
              onKeyDown={(key) => {
                if (key.key === "Enter")
                  onSelect(event.kind as Parameters<typeof onSelect>[0], event.name);
              }}
            >
              <TableCell>
                <strong>{eventLabel(event.kind, event.name)}</strong>
              </TableCell>
              <TableCell>{kindLabel(event.kind)}</TableCell>
              <TableCell>{event.metric.events.toLocaleString(formatLocale)}</TableCell>
              <TableCell>{event.metric.uniqueUsers.toLocaleString(formatLocale)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

// Numeric Custom Event measurements. Hidden entirely when a Project sends none, which is
// most of them: an empty table here would read as a broken panel rather than an unused
// capability.
function MeasurementTable({
  data,
  selected,
  onSelect,
}: {
  data: Awaited<ReturnType<typeof getBehaviorAnalytics>>;
  selected?: string;
  onSelect: (name: string | undefined) => void;
}) {
  const breakdown = data.measurementBreakdown ?? [];
  return (
    <section className="behavior-panel" aria-labelledby="measurements-title">
      <div className="behavior-panel__header">
        <div>
          <h2 id="measurements-title">{tr("数值指标")}</h2>
          <p>
            {tr("自定义事件 measurements 的汇总。点击一行按")}
            {dimensionLabel(data.dimension)}
            {tr("拆分。")}
          </p>
        </div>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{tr("指标")}</TableHead>
            <TableHead>{tr("样本")}</TableHead>
            <TableHead>{tr("总和")}</TableHead>
            <TableHead>{tr("估算总和")}</TableHead>
            <TableHead>{tr("平均")}</TableHead>
            <TableHead>{tr("中位数")}</TableHead>
            <TableHead>P90</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.measurements.map((item) => (
            <TableRow
              key={item.name}
              tabIndex={0}
              className="cursor-pointer"
              aria-selected={item.name === selected}
              onClick={() => onSelect(item.name === selected ? undefined : item.name)}
              onKeyDown={(key) => {
                if (key.key === "Enter") onSelect(item.name === selected ? undefined : item.name);
              }}
            >
              <TableCell>
                <strong>{item.name}</strong>
              </TableCell>
              <TableCell>{item.samples.toLocaleString(formatLocale)}</TableCell>
              <TableCell>{formatCompact(item.total)}</TableCell>
              <TableCell>{formatCompact(item.estimated)}</TableCell>
              <TableCell>{formatCompact(item.average)}</TableCell>
              <TableCell>{formatCompact(item.p50)}</TableCell>
              <TableCell>{formatCompact(item.p90)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {selected && breakdown.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                {selected} · {dimensionLabel(data.dimension)}
              </TableHead>
              <TableHead>{tr("样本")}</TableHead>
              <TableHead>{tr("总和")}</TableHead>
              <TableHead>{tr("平均")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {breakdown.slice(0, 12).map((row) => (
              <TableRow key={row.value}>
                <TableCell>
                  <strong>{displayDimension(row.value, data.dimension)}</strong>
                </TableCell>
                <TableCell>{row.samples.toLocaleString(formatLocale)}</TableCell>
                <TableCell>{formatCompact(row.total)}</TableCell>
                <TableCell>{formatCompact(row.average)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}
    </section>
  );
}

function AnalysisSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={compact ? "grid gap-4" : "px-4 py-6 sm:px-6 lg:px-8 lg:py-8"}
      aria-label={tr("正在加载行为分析")}
    >
      <Skeleton className="h-24" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
      <Skeleton className="h-80" />
    </div>
  );
}

function intervalLabel(value: string) {
  return tr("聚合间隔 {0}", value.replace(" MINUTE", tr(" 分钟")).replace(" HOUR", tr(" 小时")));
}
function kindLabel(value: string) {
  return (
    (
      {
        page_view: tr("访问"),
        navigation: tr("导航"),
        click: tr("点击"),
        custom: tr("自定义"),
      } as Record<string, string>
    )[value] ?? value
  );
}

function freshnessLabel(freshness: {
  latestReceivedAt?: string | null;
  ageSeconds: number | null;
}) {
  return freshness.latestReceivedAt
    ? tr("数据更新于 {0}", formatRelative(freshness.ageSeconds))
    : tr("暂无新鲜度信息");
}
