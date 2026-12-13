import { tr } from "@/i18n/network";
import { formatLocale } from "@/i18n";
import { useMemo, useState } from "react";
import { PlotChart } from "@/components/charts/PlotChart";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronDownIcon, CopyIcon, XIcon } from "lucide-react";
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
  type ResourceRoute,
  type ResourceTrendPoint,
  type ResourceFilters,
  type ResourceRow,
  type ResourceSample,
  type ResourceSampleKind,
} from "@/lib/api/resources";
import { sessionEventHref } from "@/lib/api/sessions";
import { sampleFigures } from "./sampleFigures";
import { resourceDetailPlot, type ResourceTrendRange } from "./plotData";
import { ResourceTypeBadge } from "./ResourceTypeIcon";
import {
  cacheLevel,
  countryBars,
  durationLevel,
  failureLevel,
  formatFailurePercent,
} from "./resourceLevels";
import { writeClipboardText } from "@/lib/clipboard";

const sampleKinds: { value: ResourceSampleKind; label: string }[] = [
  { value: "failed", label: tr("加载失败") },
  { value: "slow", label: tr("最慢样本") },
  { value: "recent", label: tr("最新样本") },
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
  // The drawer's own country: picking one narrows its loads and pages, not the page behind.
  const [country, setCountry] = useState(filters.country);
  const sampleFilters = { ...filters, country };
  const samples = useQuery({
    queryKey: [
      "resource-samples",
      filters.projectId,
      filters.from.toISOString(),
      filters.to.toISOString(),
      filters.environment,
      country,
      resource.type,
      resource.url,
      kind,
    ],
    queryFn: ({ signal }) => getResourceSamples(sampleFilters, resource, kind, signal),
    placeholderData: keepPreviousData,
  });
  const pending = samples.isPlaceholderData || samples.isLoading;
  const records = pending ? undefined : samples.data;
  const summary = samples.data?.summary ?? row;
  const parts = resourceURLParts(resource.url);
  return (
    <Drawer open direction="right" onOpenChange={(open) => !open && onClose()}>
      <DrawerContent className="api-detail-drawer resource-detail-drawer">
        <DrawerHeader className="api-detail-header">
          <div className="resource-detail-heading">
            <span>
              <ResourceTypeBadge type={resource.type} />
              <span className="resource-host-chip" title={tr("域名")}>
                {summary?.host || parts.host}
              </span>
            </span>
            <DrawerTitle className="resource-detail-title" title={resource.url}>
              <strong className="truncate">{parts.name}</strong>
              <button
                type="button"
                className="btn btn-ghost btn-xs btn-square"
                aria-label={tr("复制规范化资源地址")}
                onClick={() =>
                  void writeClipboardText(resource.url).then(
                    () => toast.success(tr("已复制资源地址")),
                    () => toast.error(tr("复制失败")),
                  )
                }
              >
                <CopyIcon className="size-3.5" aria-hidden="true" />
              </button>
            </DrawerTitle>
            <DrawerDescription className="resource-detail-path">
              <code className="truncate" title={parts.path}>
                {parts.path}
              </code>
            </DrawerDescription>
          </div>
          <DrawerClose asChild>
            <Button size="icon" variant="ghost" aria-label={tr("关闭详情")}>
              <XIcon />
            </Button>
          </DrawerClose>
        </DrawerHeader>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 pt-3 pb-6 *:min-w-0 *:shrink-0">
          {summary ? <ResourceSummary summary={summary} /> : null}
          {samples.data?.trend.length ? (
            <ResourceTrend
              trend={samples.data.trend}
              range={{
                from: filters.from.toISOString(),
                to: filters.to.toISOString(),
                intervalSeconds: samples.data.intervalSeconds,
              }}
            />
          ) : null}
          {country || samples.data?.countries.length || samples.data?.routes.length ? (
            <section className="grid gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-base-content/70">
                {country ? (
                  <button
                    className="btn btn-soft btn-primary btn-xs"
                    aria-label={tr("清除地区筛选")}
                    onClick={() => setCountry(undefined)}
                  >
                    {countryLabel(country)} <XIcon className="size-3" />
                  </button>
                ) : null}
                {tr("选择地区仅筛选受影响页面和加载记录")}
              </div>
              <div className="resource-detail-breakdowns">
                {samples.data?.countries.length ? (
                  <ResourceCountries
                    countries={samples.data.countries}
                    selected={country}
                    onSelect={(code) => setCountry(code === country ? undefined : code)}
                  />
                ) : null}
                <ResourceRoutes routes={records?.routes ?? []} pending={pending} />
              </div>
            </section>
          ) : null}
          <Tabs value={kind} onValueChange={(value) => setKind(value as ResourceSampleKind)}>
            <TabsList variant="line" aria-label={tr("加载记录类型")}>
              {sampleKinds.map((item) => (
                <TabsTrigger key={item.value} value={item.value}>
                  {item.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {pending ? <Skeleton className="h-48" /> : null}
          {samples.error ? (
            <AsyncError
              error={samples.error}
              title={tr("加载记录读取失败")}
              remediation={tr("缩短时间范围或稍后重新加载。")}
              onRetry={() => void samples.refetch()}
            />
          ) : null}
          {records && !records.samples.length ? (
            <p className="text-sm text-base-content/70">
              {kind === "failed"
                ? tr("当前筛选下没有失败记录。")
                : tr("这段时间没有该资源的加载记录。")}
            </p>
          ) : null}
          {records?.samples.length ? (
            <section
              className="rounded-box border border-base-300 px-3"
              aria-label={tr("加载记录")}
            >
              <ul key={JSON.stringify([country, kind])} className="resource-records">
                {records.samples.map((sample) => (
                  <SampleRow key={sample.eventId} sample={sample} projectId={filters.projectId} />
                ))}
              </ul>
              {records.truncated ? (
                <p className="mt-2 text-xs text-base-content/70">{tr("仅显示前 50 条记录。")}</p>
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
  const facts: { label: string; value: string; note?: string; level?: string; cache?: string }[] = [
    {
      label: tr("加载次数（估算）"),
      value: Math.round(summary.estimated).toLocaleString(formatLocale),
    },
    {
      label: tr("失败率（估算）"),
      value: formatFailurePercent(failure),
      level: failureLevel(failure),
      note: tr("{0} 次失败", summary.failures),
    },
    { label: "P75", value: formatResourceDuration(summary.p75), level: durationLevel(summary.p75) },
    { label: "P95", value: formatResourceDuration(summary.p95), level: durationLevel(summary.p95) },
    { label: tr("平均传输"), value: formatResourceBytes(summary.avgTransferBytes) },
    {
      label: tr("缓存命中率"),
      value: formatResourcePercent(
        summary.cacheHitRate === null ? null : summary.cacheHitRate * 100,
        1,
      ),
      cache: cacheLevel(summary.cacheHitRate),
    },
  ];
  return (
    <dl className="resource-detail-kpis" aria-label={tr("资源汇总")}>
      {facts.map((fact) => (
        <div key={fact.label}>
          <dt>{fact.label}</dt>
          <dd data-level={fact.level} data-cache={fact.cache} title={fact.value}>
            {fact.value}{" "}
            {fact.note && (
              <small className="text-xs font-normal text-base-content/70">{fact.note}</small>
            )}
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
function ResourceCountries({
  countries,
  selected,
  onSelect,
}: {
  countries: ResourceCountry[];
  selected?: string;
  onSelect: (country: string) => void;
}) {
  return (
    <section aria-label={tr("地区分布")} className="grid content-start gap-2">
      <h3 className="text-sm font-semibold">
        {tr("地区分布")}{" "}
        <small className="text-xs font-normal text-base-content/60">{tr("估算加载次数")}</small>
      </h3>
      <ol className="resource-countries">
        {countryBars(countries.slice(0, 6)).map((country) => {
          const failure = resourceFailurePercent(country);
          return (
            <li key={country.country}>
              <button
                type="button"
                className="resource-countries__row"
                aria-pressed={selected === country.country}
                title={
                  selected === country.country
                    ? tr("再次点击取消地区筛选")
                    : tr("筛选 {0} 的页面与记录", countryLabel(country.country))
                }
                onClick={() => onSelect(country.country)}
              >
                <span className="resource-countries__name" title={countryLabel(country.country)}>
                  {countryLabel(country.country)}
                </span>
                <span className="resource-countries__bar" aria-hidden="true">
                  <span style={{ transform: `scaleX(${country.share})` }} />
                </span>
                <span className="resource-countries__loads">
                  {Math.round(country.estimated).toLocaleString(formatLocale)}
                </span>
                <span className="resource-countries__failures">
                  {country.failures ? (
                    <span
                      className="badge badge-soft badge-error badge-xs"
                      title={tr("失败率（估算）{0}", formatFailurePercent(failure))}
                    >
                      {country.failures.toLocaleString(formatLocale)}
                      {tr(" 失败")}
                    </span>
                  ) : (
                    <span className="text-base-content/50">{tr("无失败")}</span>
                  )}
                </span>
                <span className="resource-countries__p95" data-level={durationLevel(country.p95)}>
                  P95 {formatResourceDuration(country.p95)}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The pages that loaded the resource most, in the drawer's country. */
function ResourceRoutes({ routes, pending }: { routes: ResourceRoute[]; pending: boolean }) {
  return (
    <section aria-label={tr("受影响页面")} className="grid content-start gap-2">
      <h3 className="text-sm font-semibold">
        {tr("受影响页面（Top 5）")}{" "}
        <small className="text-xs font-normal text-base-content/60">{tr("采样次数")}</small>
      </h3>
      {pending ? (
        <Skeleton className="h-36" />
      ) : !routes.length ? (
        <p className="text-xs text-base-content/60">{tr("暂无页面记录")}</p>
      ) : (
        <ol className="resource-routes">
          {routes.map((route) => (
            <li key={route.route}>
              <code title={route.route}>{route.route || tr("未知页面")}</code>
              <span className="tabular-nums">
                {route.loads.toLocaleString(formatLocale)}
                {tr(" 次")}
              </span>
              {route.failures ? (
                <span className="badge badge-soft badge-error badge-xs">
                  {route.failures.toLocaleString(formatLocale)}
                  {tr(" 失败")}
                </span>
              ) : (
                <span className="text-xs text-base-content/50">{tr("无失败")}</span>
              )}
              <span className="resource-countries__p95" data-level={durationLevel(route.p95)}>
                P95 {formatResourceDuration(route.p95)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Failures and P95 of the resource over the range, every country included. */
function ResourceTrend({
  trend,
  range,
}: {
  trend: ResourceTrendPoint[];
  range: ResourceTrendRange;
}) {
  const data = useMemo(() => resourceDetailPlot(trend, range), [trend, range]);
  return (
    <section aria-label={tr("单资源趋势")} className="resource-detail-trend">
      <h3 className="text-sm font-semibold">
        {tr("单资源趋势")}{" "}
        <small className="ml-1 text-xs font-normal text-base-content/60">{tr("全部地区")}</small>
      </h3>
      <div className="h-44 min-w-0">
        <PlotChart data={data} view="line" title={tr("单资源趋势")} compact />
      </div>
    </section>
  );
}

const sampleTime = new Intl.DateTimeFormat(formatLocale, {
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
    <li>
      <details className="group">
        <summary>
          <time
            dateTime={sample.timestamp}
            title={new Date(sample.timestamp).toLocaleString(formatLocale)}
          >
            {sampleTime.format(new Date(sample.timestamp))}
          </time>
          <Badge variant={sample.success ? "secondary" : "destructive"}>
            {sample.success
              ? sample.cacheHit
                ? tr("缓存命中")
                : sample.status || tr("成功")
              : sample.status
                ? tr("失败 · {0}", sample.status)
                : tr("加载失败")}
          </Badge>
          <span className="text-right" title={figures.durationTitle}>
            {figures.duration}
          </span>
          <code className="truncate" title={sample.pageUrl}>
            {sample.route || sample.pageUrl}
          </code>
          <span className="truncate">{sample.country ? countryLabel(sample.country) : "—"}</span>
          <ChevronDownIcon
            className="size-4 text-base-content/60 group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <dl className="grid grid-cols-2 gap-3 px-2 pb-3 text-xs sm:grid-cols-4 [&_dt]:mb-1 [&_dt]:text-base-content/60">
          <div>
            <dt>{tr("体积")}</dt>
            <dd title={figures.transferTitle}>{figures.transfer}</dd>
          </div>
          <div>
            <dt>Release</dt>
            <dd>{sample.release || "—"}</dd>
          </div>
          <div>
            <dt>{tr("环境类型")}</dt>
            <dd>{sample.environment || "—"}</dd>
          </div>
          <div>
            <dt>{tr("客户端信息")}</dt>
            <dd>{client || "—"}</dd>
          </div>
          <div className="col-span-full">
            <dt>{tr("页面路由")}</dt>
            <dd>{sample.pageUrl}</dd>
          </div>
        </dl>
      </details>
      <a
        className="btn btn-ghost btn-xs"
        href={sessionEventHref(projectId, sample.sessionId, sample.timestamp, sample.eventId)}
      >
        {tr("查看会话")}
      </a>
    </li>
  );
}
