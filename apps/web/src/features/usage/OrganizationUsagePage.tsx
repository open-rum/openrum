import { tr } from "@/i18n/settings";
import { formatLocale } from "@/i18n";
import { UsageFilters } from "./UsageFilters";
import { timeAxis, valueAxis, VALUE_AXIS_MARGIN_TOP } from "@/lib/charts/axes";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { ChartColumnIcon, FolderIcon, InfoIcon } from "lucide-react";
import { Bar, BarChart, BarStack, CartesianGrid, XAxis, YAxis } from "recharts";
import { ConsolePage, ConsolePageHeader, ConsoleFilterBar } from "@/components/layout/ConsolePage";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
} from "@/components/ui/chart";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { AsyncError } from "@/components/ui/AsyncState";
import { EmptyState } from "@/components/ui/EmptyState";
import { listOrganizations, listProjects } from "@/lib/api/projects";
import { useCurrentOrganization } from "@/lib/projects/currentOrganization";
import { intervalLabel } from "@/lib/charts/timeSeries";
import { useChartMotion } from "@/lib/charts/useChartMotion";
import { usageRange } from "@/lib/api/usage";
import {
  formatUsageBytes,
  loadOrganizationUsage,
  projectUsageLink,
  readUsageRange,
  summarizeUsage,
} from "./organizationUsage";
import { useBarRadiusTop } from "@/lib/charts/useBarRadius";

const chartConfig = {
  accepted: { label: tr("已接收"), color: "var(--ds-chart-1)" },
  sampled: { label: tr("采样丢弃"), color: "var(--ds-chart-2)" },
  rejected: { label: tr("已拒绝"), color: "var(--ds-warning)" },
  failed: { label: tr("处理失败"), color: "var(--ds-danger)" },
};
const number = new Intl.NumberFormat(formatLocale);
const date = new Intl.DateTimeFormat(formatLocale, {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function OrganizationUsagePage() {
  const barRadius = useBarRadiusTop();
  const navigate = useNavigate();
  const searchStr = useRouterState({ select: (state) => state.location.searchStr });
  const search = useMemo(() => new URLSearchParams(searchStr), [searchStr]);
  const [fallback] = useState(() => usageRange(7));
  const range = readUsageRange(search, fallback);
  const [projectSearch, setProjectSearch] = useState("");
  const animate = useChartMotion();
  const organizations = useQuery({ queryKey: ["organizations"], queryFn: listOrganizations });
  const orgs = organizations.data?.organizations ?? [];
  const current = useCurrentOrganization();
  const orgId = current
    ? current.organization?.id
    : (orgs.find((org) => org.id === search.get("organization"))?.id ?? orgs[0]?.id);
  const projects = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => listProjects(orgId!),
    enabled: Boolean(orgId),
  });
  const items = projects.data?.projects ?? [];
  const usage = useQuery({
    queryKey: [
      "organization-usage",
      orgId,
      items.map((item) => item.id),
      range.from.toISOString(),
      range.to.toISOString(),
      range.eventType,
    ],
    queryFn: ({ signal }) => loadOrganizationUsage(items, range, signal),
    enabled: Boolean(orgId) && projects.isSuccess,
    staleTime: 30000,
  });
  const summary = summarizeUsage(usage.data ?? [], range);
  const rows = [...(usage.data ?? [])]
    .filter(({ project }) =>
      `${project.name} ${project.slug}`.toLowerCase().includes(projectSearch.toLowerCase()),
    )
    .sort((a, b) => (b.usage?.totals.accepted ?? -1) - (a.usage?.totals.accepted ?? -1));
  const hasData = (usage.data?.length ?? 0) > summary.unavailable;
  const update = (patch: Record<string, string>) => {
    const next = Object.fromEntries(search);
    Object.assign(next, { from: range.from.toISOString(), to: range.to.toISOString() }, patch);
    void navigate({ to: "/usage", search: next });
  };

  return (
    <ConsolePage width="fluid">
      <ConsolePageHeader
        title={tr("组织用量")}
        description={tr("从组织视角查看各项目的数据接收与处理情况，覆盖全部环境。")}
      />
      <ConsoleFilterBar
        primary={
          <>
            <Select value={orgId ?? ""} onValueChange={(organization) => update({ organization })}>
              <SelectTrigger aria-label={tr("组织")} className="min-w-40">
                <SelectValue placeholder={tr("选择组织")} />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {orgs.map((org) => (
                    <SelectItem key={org.id} value={org.id}>
                      {org.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <UsageFilters range={range} onChange={update} />
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-base-content/70">
        <span>
          {date.format(range.from)} — {date.format(range.to)}
          {tr(" · 本地时区 · 覆盖全部环境")}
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
      {organizations.error || projects.error ? (
        <AsyncError
          title={tr("组织项目加载失败")}
          remediation={tr("请刷新重试，或检查当前组织权限。")}
          error={organizations.error ?? projects.error}
          onRetry={() => {
            void organizations.refetch();
            void projects.refetch();
          }}
        />
      ) : null}
      {organizations.isLoading || (orgId && projects.isLoading) || usage.isLoading ? (
        <div className="flex flex-col gap-5" aria-label={tr("正在加载组织用量")}>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {Array.from({ length: 5 }, (_, index) => (
              <Skeleton className="h-24 rounded-box" key={index} />
            ))}
          </div>
          <Skeleton className="h-80 rounded-box" />
          <Skeleton className="h-64 rounded-box" />
        </div>
      ) : null}
      {usage.error ? (
        <AsyncError
          title={tr("用量加载失败")}
          remediation={tr("请缩短时间范围或重新加载。")}
          error={usage.error}
          onRetry={() => void usage.refetch()}
        />
      ) : null}
      {usage.data && summary.unavailable > 0 ? (
        <Alert>
          <AlertTitle>{hasData ? tr("部分项目用量不可用") : tr("所有项目用量暂不可用")}</AlertTitle>
          <AlertDescription>
            {tr(
              "{0} 个项目查询失败。汇总仅包含成功加载的项目，占比暂不展示；请刷新重试。",
              summary.unavailable,
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      {usage.data && items.length === 0 ? (
        <EmptyState
          icon={FolderIcon}
          title={tr("还没有项目")}
          description={tr("创建并接入项目后，即可在此比较用量。")}
        />
      ) : null}
      {organizations.isSuccess && !orgs.length ? (
        <EmptyState
          icon={FolderIcon}
          title={tr("暂无可访问的组织")}
          description={tr("加入组织并接入项目后，即可查看用量统计。")}
        />
      ) : null}
      {hasData ? (
        <>
          <section
            className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5"
            aria-label={tr("组织用量摘要")}
          >
            {(
              [
                {
                  label: tr("已接收"),
                  value: number.format(summary.totals.accepted),
                  tone: "",
                },
                {
                  label: tr("采样丢弃"),
                  value: number.format(summary.totals.sampled),
                  tone: "",
                },
                {
                  label: tr("已拒绝"),
                  value: number.format(summary.totals.rejected),
                  tone: summary.totals.rejected > 0 ? "text-warning" : "",
                },
                {
                  label: tr("处理失败"),
                  value: number.format(summary.totals.failed),
                  tone: summary.totals.failed > 0 ? "text-error" : "",
                },
                {
                  label: tr("传输流量"),
                  value: formatUsageBytes(summary.totals.bytes),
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
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <CardTitle>{tr("用量趋势")}</CardTitle>
                {summary.intervalSeconds ? (
                  <span className="text-xs text-base-content/70">
                    {tr("自动 · 每 ")}
                    {intervalLabel(summary.intervalSeconds)}
                  </span>
                ) : null}
              </div>
              <CardDescription>
                {tr(
                  "按处理结果分组展示事件量变化；采样丢弃仅统计已上报记录，接收与后续处理失败可能涉及同一事件。",
                )}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {summary.truncated ? (
                <Alert>
                  <AlertTitle>{tr("趋势明细不完整")}</AlertTitle>
                  <AlertDescription>
                    {tr(
                      "查询已达到明细上限，请缩短时间范围或筛选事件类型。上方摘要与表格仍使用完整汇总，暂不绘制可能误导的趋势。",
                    )}
                  </AlertDescription>
                </Alert>
              ) : summary.series.length ? (
                <ChartContainer
                  config={chartConfig}
                  className="h-64 w-full aspect-auto"
                  initialDimension={{ width: 960, height: 256 }}
                  aria-label={tr("事件处理结果趋势")}
                >
                  <BarChart
                    data={summary.series}
                    accessibilityLayer
                    margin={{ top: VALUE_AXIS_MARGIN_TOP, right: 0, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid vertical={false} />
                    <XAxis
                      dataKey="bucket"
                      minTickGap={50}
                      {...timeAxis((value) => date.format(new Date(String(value))))}
                    />
                    <YAxis {...valueAxis({ unit: tr("条事件") })} />
                    <ChartTooltip
                      content={
                        <ChartTooltipContent
                          labelFormatter={(value) => date.format(new Date(value))}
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
                  description={tr("可以扩大时间范围，或确认 SDK 已开始上报。")}
                />
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
      {usage.data && items.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{tr("项目用量")}</CardTitle>
            <CardDescription>
              {tr(
                "按已接收量从高到低排列。占比为当前组织可访问项目的接收量占比；搜索只过滤下方表格。",
              )}
            </CardDescription>
            <Input
              aria-label={tr("搜索项目")}
              placeholder={tr("搜索项目名称或标识")}
              value={projectSearch}
              onChange={(event) => setProjectSearch(event.target.value)}
              className="mt-2 max-w-sm"
            />
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tr("项目")}</TableHead>
                  <TableHead className="text-right">{tr("已接收")}</TableHead>
                  <TableHead>{tr("接收量占比")}</TableHead>
                  <TableHead className="text-right">{tr("采样丢弃")}</TableHead>
                  <TableHead className="text-right">{tr("已拒绝")}</TableHead>
                  <TableHead className="text-right">{tr("处理失败")}</TableHead>
                  <TableHead className="text-right">{tr("传输流量")}</TableHead>
                  <TableHead className="text-right">{tr("操作")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ project, usage: data }) => {
                  const sharePct =
                    data && !summary.unavailable && summary.totals.accepted
                      ? (data.totals.accepted / summary.totals.accepted) * 100
                      : undefined;
                  return (
                    <TableRow key={project.id}>
                      <TableCell>
                        <a
                          className="font-medium hover:underline"
                          href={projectUsageLink(project.id, range)}
                        >
                          {project.name}
                        </a>
                        <p className="mt-1 text-xs text-base-content/70">{project.slug}</p>
                      </TableCell>
                      {data ? (
                        <>
                          <TableCell className="text-right font-medium tabular-nums">
                            {number.format(data.totals.accepted)}
                          </TableCell>
                          <TableCell>
                            {sharePct === undefined ? (
                              <span className="text-base-content/70">—</span>
                            ) : (
                              <div className="flex items-center gap-2">
                                <progress
                                  className="progress progress-primary h-1.5 w-16"
                                  value={sharePct}
                                  max={100}
                                  aria-hidden="true"
                                />
                                <span className="text-xs tabular-nums">
                                  {`${sharePct.toFixed(1)}%`}
                                </span>
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {number.format(data.totals.sampled)}
                          </TableCell>
                          <TableCell
                            className={`text-right tabular-nums ${
                              data.totals.rejected > 0 ? "text-warning" : ""
                            }`}
                          >
                            {number.format(data.totals.rejected)}
                          </TableCell>
                          <TableCell
                            className={`text-right tabular-nums ${
                              data.totals.failed > 0 ? "text-error" : ""
                            }`}
                          >
                            {number.format(data.totals.failed)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatUsageBytes(data.totals.bytes)}
                          </TableCell>
                        </>
                      ) : (
                        <TableCell colSpan={6} className="text-base-content/70">
                          {tr("查询失败，未计入汇总")}
                        </TableCell>
                      )}
                      <TableCell className="text-right">
                        <Button variant="ghost" size="sm" asChild>
                          <a href={projectUsageLink(project.id, range)}>{tr("查看明细")}</a>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {!rows.length ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-base-content/70">
                      {tr("没有匹配的项目")}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}
    </ConsolePage>
  );
}
