import { tr } from "@/i18n/settings";
import { formatLocale } from "@/i18n";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ChartColumnIcon, DownloadIcon, InfoIcon, SlidersHorizontalIcon } from "lucide-react";
import { Bar, BarChart, BarStack, CartesianGrid, XAxis, YAxis } from "recharts";
import { ConsoleFilterBar, ConsolePage, ConsolePageHeader } from "@/components/layout/ConsolePage";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AsyncError } from "@/components/ui/AsyncState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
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
import { getProject, type Project } from "@/lib/api/projects";
import { getUsage, usageRange, usageURL } from "@/lib/api/usage";
import { timeAxis, valueAxis, VALUE_AXIS_MARGIN_TOP } from "@/lib/charts/axes";
import { intervalLabel } from "@/lib/charts/timeSeries";
import { useBarRadiusTop } from "@/lib/charts/useBarRadius";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import {
  formatUsageBytes,
  readUsageRange,
  summarizeProjectUsage,
  usageEventTypeLabel,
  usageOutcomeInfo,
  usageReasonLabel,
  usageTypes,
} from "./organizationUsage";
import { UsageFilters } from "./UsageFilters";

const chartConfig = {
  accepted: { label: tr("已接收"), color: "var(--ds-chart-1)" },
  sampled: { label: tr("采样丢弃"), color: "var(--ds-chart-2)" },
  rejected: { label: tr("已拒绝"), color: "var(--ds-warning)" },
  failed: { label: tr("处理失败"), color: "var(--ds-danger)" },
};

const numberFormat = new Intl.NumberFormat(formatLocale);
const dateFormat = new Intl.DateTimeFormat(formatLocale, {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const INITIAL_BREAKDOWN_ROWS = 20;

export function UsagePage() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const projectQuery = useQuery({
    queryKey: ["project", projectId],
    queryFn: ({ signal }) => getProject(projectId!, signal),
    enabled: Boolean(projectId),
  });
  if (projectQuery.isLoading) return <UsageSkeleton />;
  if (projectQuery.error)
    return (
      <ConsolePage width="wide">
        <ConsolePageHeader title={tr("项目用量")} />
        <AsyncError
          title={tr("项目加载失败")}
          error={projectQuery.error}
          remediation={tr("请确认项目存在且你有访问权限。")}
          onRetry={() => void projectQuery.refetch()}
        />
      </ConsolePage>
    );
  const project = projectQuery.data;
  if (!project)
    return (
      <ConsolePage width="wide">
        <ConsolePageHeader title={tr("项目用量")} description={tr("请先创建并接入项目。")} />
      </ConsolePage>
    );
  return <ProjectUsage key={project.id} project={project} />;
}

function ProjectUsage({ project }: { project: Project }) {
  const navigate = useNavigate();
  const barRadius = useBarRadiusTop();
  const animate = useChartMotion();
  const fallback = useMemo(() => usageRange(7), []);
  const search = useRouterState({ select: (state) => state.location.searchStr });
  const range = useMemo(
    () => readUsageRange(new URLSearchParams(search), fallback),
    [search, fallback],
  );
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_BREAKDOWN_ROWS);
  const usage = useQuery({
    queryKey: [
      "usage",
      project.id,
      range.from.toISOString(),
      range.to.toISOString(),
      range.eventType,
    ],
    queryFn: ({ signal }) => getUsage(project.id, range, signal),
  });

  const summary = useMemo(
    () => (usage.data ? summarizeProjectUsage(usage.data, range) : undefined),
    [usage.data, range],
  );

  const updateRange = (patch: Record<string, string>) => {
    setVisibleLimit(INITIAL_BREAKDOWN_ROWS);
    const current = Object.fromEntries(new URLSearchParams(search));
    void navigate({
      to: "/settings/project/$projectId/usage",
      params: { projectId: project.id },
      search: {
        ...current,
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        ...patch,
      },
    });
  };

  const breakdownRows = useMemo(
    () => (usage.data ? [...usage.data.breakdown].reverse() : []),
    [usage.data],
  );
  const shownRows = breakdownRows.slice(0, visibleLimit);

  return (
    <ConsolePage width="wide">
      <ConsolePageHeader
        title={tr("项目用量")}
        description={tr("{0} · 统计各类型事件的接收、采样、拒收与传输流量情况。", project.name)}
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/settings/project/$projectId/sampling" params={{ projectId: project.id }}>
                <SlidersHorizontalIcon data-icon="inline-start" />
                {tr("配置采样")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <a href={usageURL(project.id, range, true)} download>
                <DownloadIcon data-icon="inline-start" />
                {tr("导出 CSV")}
              </a>
            </Button>
          </>
        }
      />
      <ConsoleFilterBar primary={<UsageFilters range={range} onChange={updateRange} />} />
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-base-content/70">
        <span>
          {dateFormat.format(range.from)} — {dateFormat.format(range.to)}
          {tr(" · 覆盖全部环境 ·")}{" "}
          {usageTypes.find(([type]) => type === range.eventType)?.[1] ?? tr("全部事件")}
        </span>
        <span
          className="tooltip tooltip-right"
          data-tip={tr(
            "按 UTC 小时或天聚合，包含测试事件；传输流量非磁盘占用，接收量非配额使用率。",
          )}
        >
          <button
            type="button"
            className="btn btn-ghost btn-xs btn-circle text-base-content/60"
            aria-label={tr("用量统计口径说明")}
          >
            <InfoIcon className="size-3.5" aria-hidden="true" />
          </button>
        </span>
      </div>

      {usage.isLoading ? <UsageSkeleton compact /> : null}
      {usage.error ? (
        <AsyncError
          error={usage.error}
          title={tr("用量加载失败")}
          remediation={tr("可重新加载，或凭 Request ID 联系管理员。采样等配置可前往数据管理查看。")}
          onRetry={() => void usage.refetch()}
        />
      ) : null}

      {usage.data && summary ? (
        <>
          <section
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
            aria-label={tr("用量摘要")}
          >
            {(
              [
                {
                  label: tr("已接收"),
                  value: numberFormat.format(usage.data.totals.accepted),
                  tone: "",
                },
                {
                  label: tr("估算原始"),
                  value: numberFormat.format(Math.round(usage.data.totals.estimated)),
                  tone: "",
                },
                {
                  label: tr("采样丢弃"),
                  value: numberFormat.format(usage.data.totals.sampled),
                  tone: "",
                },
                {
                  label: tr("已拒绝"),
                  value: numberFormat.format(usage.data.totals.rejected),
                  tone: usage.data.totals.rejected > 0 ? "text-warning" : "",
                },
                {
                  label: tr("处理失败"),
                  value: numberFormat.format(usage.data.totals.failed),
                  tone: usage.data.totals.failed > 0 ? "text-error" : "",
                },
                {
                  label: tr("传输流量"),
                  value: formatUsageBytes(usage.data.totals.bytes),
                  tone: "",
                },
              ] as const
            ).map((item) => (
              <Card key={item.label}>
                <CardHeader>
                  <CardDescription>{item.label}</CardDescription>
                  <CardTitle className={`text-2xl tabular-nums ${item.tone}`}>
                    {item.value}
                  </CardTitle>
                </CardHeader>
              </Card>
            ))}
          </section>

          <section
            className="grid gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(260px,1fr)]"
            aria-label={tr("用量趋势与分布")}
          >
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <CardTitle>{tr("用量趋势")}</CardTitle>
                  {usage.data.intervalSeconds ? (
                    <span className="text-xs text-base-content/70">
                      {tr("自动 · 每 ")}
                      {intervalLabel(usage.data.intervalSeconds)}
                    </span>
                  ) : null}
                </div>
                <CardDescription>
                  {tr("按处理结果分组展示时间区间内的事件量变化。")}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {summary.truncated ? (
                  <Alert>
                    <AlertTitle>{tr("趋势明细不完整")}</AlertTitle>
                    <AlertDescription>
                      {tr(
                        "查询已达到明细上限，请缩短时间范围或筛选事件类型。上方摘要仍为完整汇总。",
                      )}
                    </AlertDescription>
                  </Alert>
                ) : summary.series.length ? (
                  <ChartContainer
                    config={chartConfig}
                    className="aspect-auto h-60 w-full"
                    initialDimension={{ width: 720, height: 240 }}
                    aria-label={tr("项目事件处理结果趋势")}
                  >
                    <BarChart
                      data={summary.series}
                      accessibilityLayer
                      margin={{ top: VALUE_AXIS_MARGIN_TOP, right: 0, bottom: 0, left: 0 }}
                    >
                      <CartesianGrid vertical={false} />
                      <XAxis
                        dataKey="bucket"
                        minTickGap={48}
                        {...timeAxis((value) => dateFormat.format(new Date(String(value))))}
                      />
                      <YAxis allowDecimals={false} {...valueAxis({ unit: tr("条事件") })} />
                      <ChartTooltip
                        content={
                          <ChartTooltipContent
                            labelFormatter={(value) => dateFormat.format(new Date(value))}
                          />
                        }
                      />
                      <ChartLegend content={<ChartLegendContent />} />
                      <BarStack stackId="outcomes" radius={barRadius}>
                        {Object.entries(chartConfig).map(([key]) => (
                          <Bar
                            key={key}
                            dataKey={key}
                            fill={`var(--color-${key})`}
                            isAnimationActive={animate}
                          />
                        ))}
                      </BarStack>
                    </BarChart>
                  </ChartContainer>
                ) : (
                  <EmptyState
                    icon={ChartColumnIcon}
                    title={tr("当前范围暂无用量记录")}
                    description={tr("可扩大时间范围，或确认 SDK 已开始向该项目上报事件。")}
                  />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{tr("事件类型分布")}</CardTitle>
                <CardDescription>
                  {tr("点击类型可筛选当前视图，再次点击恢复全部。")}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {summary.byEventType.length ? (
                  <ol className="flex flex-col gap-1.5" aria-label={tr("按事件类型的用量占比")}>
                    {summary.byEventType.map((item) => {
                      const active = range.eventType === item.eventType;
                      const pct = `${Math.round(item.share * 100)}%`;
                      return (
                        <li key={item.eventType}>
                          <button
                            type="button"
                            aria-pressed={active}
                            className={`flex w-full flex-col gap-1.5 rounded-field px-2.5 py-2 text-left transition-colors ${
                              active ? "bg-primary/10" : "hover:bg-base-200/70"
                            }`}
                            onClick={() =>
                              updateRange({
                                eventType: active ? "all" : item.eventType,
                              })
                            }
                          >
                            <div className="flex items-baseline justify-between gap-2 text-sm">
                              <span className={active ? "font-semibold" : "font-medium"}>
                                {item.label}
                              </span>
                              <span className="text-xs text-base-content/70 tabular-nums">
                                {numberFormat.format(item.events)} · {pct}
                              </span>
                            </div>
                            <progress
                              className="progress progress-primary h-1.5 w-full"
                              value={item.width}
                              max={100}
                              aria-hidden="true"
                            />
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <p className="py-10 text-center text-sm text-base-content/70">
                    {tr("暂无分布数据")}
                  </p>
                )}
              </CardContent>
            </Card>
          </section>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <CardTitle>{tr("处理明细")}</CardTitle>
                {breakdownRows.length > 0 ? (
                  <span className="text-xs text-base-content/70 tabular-nums">
                    {tr("共 ")}
                    {numberFormat.format(breakdownRows.length)}
                    {tr(" 条记录")}
                  </span>
                ) : null}
              </div>
              <CardDescription>
                {tr("按时间倒序展示各时间桶的事件类型、处理结果与原因。")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tr("时间")}</TableHead>
                    <TableHead>{tr("事件类型")}</TableHead>
                    <TableHead>{tr("处理结果")}</TableHead>
                    <TableHead>{tr("原因")}</TableHead>
                    <TableHead className="text-right">{tr("事件数")}</TableHead>
                    <TableHead className="text-right">{tr("估算原始")}</TableHead>
                    <TableHead className="text-right">{tr("传输流量")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shownRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-10 text-center text-base-content/70">
                        {tr("当前范围没有用量记录。")}
                      </TableCell>
                    </TableRow>
                  ) : (
                    shownRows.map((row) => {
                      const outcome = usageOutcomeInfo(row.outcome);
                      return (
                        <TableRow
                          key={`${row.bucket}:${row.eventType}:${row.outcome}:${row.reason}`}
                        >
                          <TableCell className="whitespace-nowrap tabular-nums">
                            {dateFormat.format(new Date(row.bucket))}
                          </TableCell>
                          <TableCell>
                            <span className="badge badge-outline badge-sm">
                              {usageEventTypeLabel(row.eventType)}
                            </span>
                          </TableCell>
                          <TableCell>
                            <span className={outcome.badgeClass}>{outcome.label}</span>
                          </TableCell>
                          <TableCell className="text-base-content/75">
                            {usageReasonLabel(row.reason)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {numberFormat.format(row.events)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {numberFormat.format(Math.round(row.estimated))}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatUsageBytes(row.bytes)}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
              {breakdownRows.length > shownRows.length ? (
                <div className="mt-4 flex items-center justify-between gap-3 border-t border-base-300 pt-3 text-xs text-base-content/70">
                  <span className="tabular-nums">
                    {tr("已展示最新 ")}
                    {numberFormat.format(shownRows.length)} /{" "}
                    {tr("{0} 条", numberFormat.format(breakdownRows.length))}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setVisibleLimit((current) => current + 50)}
                    >
                      {tr("加载更多")}
                    </Button>
                    {breakdownRows.length <= 200 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setVisibleLimit(breakdownRows.length)}
                      >
                        {tr("展开全部")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </>
      ) : null}
    </ConsolePage>
  );
}

function UsageSkeleton({ compact = false }: { compact?: boolean }) {
  const body = (
    <div className="flex flex-col gap-5" aria-label={tr("正在加载用量")}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton className="h-24 rounded-box" key={index} />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(260px,1fr)]">
        <Skeleton className="h-80 rounded-box" />
        <Skeleton className="h-80 rounded-box" />
      </div>
      <Skeleton className="h-64 rounded-box" />
    </div>
  );
  if (compact) return body;
  return (
    <ConsolePage width="wide" aria-label={tr("正在加载用量")}>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <Skeleton className="h-14 w-full rounded-2xl" />
      {body}
    </ConsolePage>
  );
}
