import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { XIcon } from "lucide-react";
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
  resourceTypeLabel,
  type ResourceCountry,
  type ResourceFilters,
  type ResourceRow,
  type ResourceSample,
  type ResourceSampleKind,
} from "@/lib/api/resources";
import { sessionEventHref } from "@/lib/api/sessions";
import { sampleFigures } from "./sampleFigures";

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
  return (
    <Drawer open direction="right" onOpenChange={(open) => !open && onClose()}>
      <DrawerContent className="api-detail-drawer">
        <DrawerHeader className="api-detail-header">
          <div>
            <span>
              <Badge variant="outline">{resourceTypeLabel(resource.type)}</Badge>
              {summary ? (
                <Badge variant={summary.failures ? "destructive" : "secondary"}>
                  {formatResourcePercent(resourceFailurePercent(summary), 1)} 失败（估算）
                </Badge>
              ) : null}
              {filters.country ? (
                <Badge variant="outline">加载记录：{countryLabel(filters.country)}</Badge>
              ) : null}
            </span>
            <DrawerTitle className="break-all">{resource.url}</DrawerTitle>
            <DrawerDescription>
              资源地址已去除 query、fragment 与构建哈希；汇总指标覆盖所选时间范围的全部地区。
            </DrawerDescription>
          </div>
          <DrawerClose asChild>
            <Button size="icon" variant="ghost" aria-label="关闭详情">
              <XIcon />
            </Button>
          </DrawerClose>
        </DrawerHeader>
        <div className="grid gap-4 overflow-y-auto px-4 pb-6">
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
  const facts: [string, string][] = [
    ["加载次数（估算）", Math.round(summary.estimated).toLocaleString()],
    ["失败率（估算）", formatResourcePercent(resourceFailurePercent(summary), 2)],
    [
      "P75 / P95",
      `${formatResourceDuration(summary.p75)} / ${formatResourceDuration(summary.p95)}`,
    ],
    ["平均传输", formatResourceBytes(summary.avgTransferBytes)],
    [
      "缓存命中率",
      formatResourcePercent(summary.cacheHitRate === null ? null : summary.cacheHitRate * 100, 1),
    ],
    ["域名", summary.host || "—"],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3" aria-label="资源汇总">
      {facts.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-base-content/70">{label}</dt>
          <dd className="truncate font-semibold tabular-nums" title={value}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The resource's top countries, from its raw loads. */
function ResourceCountries({ countries }: { countries: ResourceCountry[] }) {
  return (
    <section className="api-detail-section" aria-label="地区分布">
      <h3 className="mb-2 text-sm font-semibold">地区分布</h3>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>国家/地区</TableHead>
            <TableHead className="apis-number">加载（估算）</TableHead>
            <TableHead className="apis-number">失败</TableHead>
            <TableHead className="apis-number">P95</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {countries.map((country) => (
            <TableRow key={country.country}>
              <TableCell>{countryLabel(country.country)}</TableCell>
              <TableCell className="apis-number">
                {Math.round(country.estimated).toLocaleString()}
              </TableCell>
              <TableCell className="apis-number">{country.failures.toLocaleString()}</TableCell>
              <TableCell className="apis-number">{formatResourceDuration(country.p95)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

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
        {new Date(sample.timestamp).toLocaleString()}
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
          className="link link-hover text-sm"
          href={sessionEventHref(projectId, sample.sessionId, sample.timestamp, sample.eventId)}
        >
          查看会话
        </a>
      </TableCell>
    </TableRow>
  );
}
