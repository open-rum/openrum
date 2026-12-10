import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CopyIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { AsyncError } from "@/components/ui/AsyncState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { countryLabel } from "@/features/filters/dimensionLabels";
import {
  formatResourceBytes,
  formatResourceDuration,
  formatResourcePercent,
  getResourceSamples,
  initialSampleKind,
  resourceFailurePercent,
  resourceURLParts,
  type ResourceCountry,
  type ResourceFilters,
  type ResourceRow,
  type ResourceSample,
  type ResourceSampleKind,
} from "@/lib/api/resources";
import { sessionEventHref } from "@/lib/api/sessions";
import { sampleFigures } from "./sampleFigures";
import { ResourceTypeBadge } from "./ResourceTypeIcon";
import { cacheLevel, countryBars, durationLevel, failureLevel } from "./resourceLevels";

const sampleKinds: { value: ResourceSampleKind; label: string }[] = [
  { value: "failed", label: "加载失败" },
  { value: "slow", label: "最慢样本" },
  { value: "recent", label: "最新样本" },
];

/**
 * One resource's stored loads, opened from the table, the top lists or a link. Its aggregate
 * comes with the samples, so the header never depends on the resource being on screen.
 */
export function ResourceDetail({
  filters,
  resource,
  row,
  onClose,
}: {
  filters: ResourceFilters;
  resource: { url: string; type: string };
  /** The resource's aggregates when it is on the current page; shown until the drawer's arrive. */
  row?: ResourceRow;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<ResourceSampleKind>(() =>
    initialSampleKind(filters.sample, row),
  );
  const samples = useQuery({
    queryKey: [
      "resource-samples",
      filters.projectId,
      filters.from.toISOString(),
      filters.to.toISOString(),
      filters.environment,
      filters.country,
      resource.type,
      resource.url,
      kind,
    ],
    queryFn: ({ signal }) => getResourceSamples(filters, resource, kind, signal),
    placeholderData: keepPreviousData,
  });
  const summary = samples.data?.summary ?? row;
  const parts = resourceURLParts(resource.url);
  return (
    <Drawer open direction="right" onOpenChange={(open) => !open && onClose()}>
      <DrawerContent className="api-detail-drawer">
        <DrawerHeader className="api-detail-header">
          <div className="resource-detail-heading">
            <span>
              <ResourceTypeBadge type={resource.type} />
              <span className="resource-host-chip" title="域名">
                {summary?.host || parts.host}
              </span>
              {summary ? (
                <Badge variant={summary.failures ? "destructive" : "secondary"}>
                  {formatResourcePercent(resourceFailurePercent(summary), 1)} 失败（估算）
                </Badge>
              ) : null}
              {filters.country ? (
                <Badge variant="outline">加载记录：{countryLabel(filters.country)}</Badge>
              ) : null}
            </span>
            <DrawerTitle className="resource-detail-title" title={resource.url}>
              {parts.name}
              <button
                type="button"
                className="btn btn-ghost btn-xs btn-square"
                aria-label="复制完整资源地址"
                onClick={() =>
                  void navigator.clipboard?.writeText(resource.url).then(
                    () => toast.success("已复制资源地址"),
                    () => toast.error("复制失败"),
                  )
                }
              >
                <CopyIcon className="size-3.5" aria-hidden="true" />
              </button>
            </DrawerTitle>
            <DrawerDescription className="resource-detail-path">
              {parts.path} · 地址已去除 query、fragment 与构建哈希；汇总覆盖所选时间范围的全部地区。
            </DrawerDescription>
          </div>
          <DrawerClose asChild>
            <Button size="icon" variant="ghost" aria-label="关闭详情">
              <XIcon />
            </Button>
          </DrawerClose>
        </DrawerHeader>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 pb-6 *:min-w-0 *:shrink-0">
          {summary ? <ResourceSummary summary={summary} /> : null}
          {samples.data?.countries.length ? (
            <ResourceCountries countries={samples.data.countries} />
          ) : null}
          <Tabs value={kind} onValueChange={(value) => setKind(value as ResourceSampleKind)}>
            <TabsList variant="line" aria-label="加载记录类型">
              {sampleKinds.map((item) => (
                <TabsTrigger key={item.value} value={item.value}>
                  {item.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {samples.isLoading ? <Skeleton className="h-48" /> : null}
          {samples.error ? (
            <AsyncError
              error={samples.error}
              title="加载记录读取失败"
              remediation="缩短时间范围或稍后重新加载。"
              onRetry={() => void samples.refetch()}
            />
          ) : null}
          {samples.data && !samples.data.samples.length ? (
            <p className="text-sm text-base-content/70">
              {kind === "failed"
                ? "这段时间该资源没有加载失败。"
                : "这段时间没有该资源的加载记录。"}
            </p>
          ) : null}
          {samples.data?.samples.length ? (
            <section className="api-detail-section" aria-label="加载记录">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>时间</TableHead>
                    <TableHead>结果</TableHead>
                    <TableHead className="apis-number">耗时</TableHead>
                    <TableHead className="apis-number">传输</TableHead>
                    <TableHead>国家/地区</TableHead>
                    <TableHead>页面与环境</TableHead>
                    <TableHead>
                      <span className="sr-only">操作</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {samples.data.samples.map((sample) => (
                    <SampleRow key={sample.eventId} sample={sample} projectId={filters.projectId} />
                  ))}
                </TableBody>
              </Table>
              {samples.data.truncated ? (
                <p className="mt-2 text-xs text-base-content/70">仅显示前 50 条记录。</p>
              ) : null}
            </section>
          ) : null}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function ResourceSummary({ summary }: { summary: ResourceRow }) {
  const failure = resourceFailurePercent(summary);
  const facts: { label: string; value: string; level?: string; cache?: string }[] = [
    { label: "加载次数（估算）", value: Math.round(summary.estimated).toLocaleString() },
    {
      label: "失败率（估算）",
      value: formatResourcePercent(failure, 2),
      level: failureLevel(failure),
    },
    { label: "P75", value: formatResourceDuration(summary.p75), level: durationLevel(summary.p75) },
    { label: "P95", value: formatResourceDuration(summary.p95), level: durationLevel(summary.p95) },
    { label: "平均传输", value: formatResourceBytes(summary.avgTransferBytes) },
    {
      label: "缓存命中率",
      value: formatResourcePercent(
        summary.cacheHitRate === null ? null : summary.cacheHitRate * 100,
        1,
      ),
      cache: cacheLevel(summary.cacheHitRate),
    },
  ];
  return (
    <dl className="resource-detail-kpis" aria-label="资源汇总">
      {facts.map((fact) => (
        <div key={fact.label}>
          <dt>{fact.label}</dt>
          <dd data-level={fact.level} data-cache={fact.cache} title={fact.value}>
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The resource's top countries, from its raw loads: a bar scaled to the busiest country, then
 * loads, failures and P95, so a slow or failing country stands out at a glance.
 */
function ResourceCountries({ countries }: { countries: ResourceCountry[] }) {
  return (
    <section aria-label="地区分布" className="grid gap-2">
      <h3 className="text-sm font-semibold">地区分布</h3>
      <ol className="resource-countries">
        {countryBars(countries).map((country) => {
          const failure = resourceFailurePercent(country);
          return (
            <li key={country.country}>
              <span className="resource-countries__name">{countryLabel(country.country)}</span>
              <span className="resource-countries__bar" aria-hidden="true">
                <span style={{ transform: `scaleX(${country.share})` }} />
              </span>
              <span className="resource-countries__loads">
                {Math.round(country.estimated).toLocaleString()}
              </span>
              <span className="resource-countries__failures">
                {country.failures ? (
                  <span
                    className="badge badge-soft badge-error badge-xs"
                    title={`失败率（估算）${formatResourcePercent(failure, 1)}`}
                  >
                    {country.failures.toLocaleString()} 失败
                  </span>
                ) : (
                  <span className="text-base-content/50">无失败</span>
                )}
              </span>
              <span className="resource-countries__p95" data-level={durationLevel(country.p95)}>
                P95 {formatResourceDuration(country.p95)}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const sampleTime = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function SampleRow({ sample, projectId }: { sample: ResourceSample; projectId: string }) {
  const client = [
    sample.browser && `${sample.browser} ${sample.browserVersion ?? ""}`.trim(),
    sample.os,
  ]
    .filter(Boolean)
    .join(" · ");
  const figures = sampleFigures(sample);
  return (
    <TableRow>
      <TableCell className="whitespace-nowrap tabular-nums">
        <time dateTime={sample.timestamp} title={new Date(sample.timestamp).toLocaleString()}>
          {sampleTime.format(new Date(sample.timestamp))}
        </time>
      </TableCell>
      <TableCell>
        {sample.success ? (
          <Badge variant="secondary">
            {sample.cacheHit ? "缓存命中" : sample.status || "成功"}
          </Badge>
        ) : (
          <Badge variant="destructive">
            {sample.status ? `失败 · ${sample.status}` : "加载失败"}
          </Badge>
        )}
      </TableCell>
      <TableCell className="apis-number" title={figures.durationTitle}>
        {figures.duration}
      </TableCell>
      <TableCell className="apis-number" title={figures.transferTitle}>
        {figures.transfer}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        {sample.country ? countryLabel(sample.country) : "—"}
      </TableCell>
      <TableCell className="min-w-0">
        <code className="block truncate text-xs" title={sample.pageUrl}>
          {sample.route || sample.pageUrl}
        </code>
        <small className="text-base-content/70">
          {[sample.environment, sample.release, client].filter(Boolean).join(" · ")}
        </small>
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <a
          className="btn btn-ghost btn-xs"
          href={sessionEventHref(projectId, sample.sessionId, sample.timestamp, sample.eventId)}
        >
          查看会话
        </a>
      </TableCell>
    </TableRow>
  );
}
