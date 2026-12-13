import { tr } from "@/i18n/network";
import { formatLocale } from "@/i18n";
import { useState } from "react";
import { CopyIcon, ChartLineIcon, InfoIcon, ListIcon, XIcon } from "lucide-react";
import { writeClipboardText } from "@/lib/clipboard";
import { countryLabel } from "@/features/filters/dimensionLabels";
import { toast } from "sonner";
import { failureLabel } from "./sampleFormat";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  apiFailureLevel,
  apiFailureRate,
  formatAPIFailureRate,
  formatAPIPercent,
  sampledNote,
  formatAPIBytes,
  formatAPIDuration,
  formatAPILatencyBucket,
  minimumAPISamples,
  sampleCountLabel,
  type APIFilters,
  type APIsResponse,
} from "@/lib/api/apis";
import { ApiCharts } from "./ApiCharts";
import { ApiSamples } from "./ApiSamples";
import type { ApiTrendRange } from "./plotData";

type Detail = NonNullable<APIsResponse["detail"]>;

export function ApiDetail({
  detail,
  range,
  filters,
  projectId,
  onClose,
}: {
  detail: Detail;
  range: ApiTrendRange;
  /** The page's filters, which also select the endpoint, so its requests can be listed. */
  filters: APIFilters;
  projectId: string;
  onClose: () => void;
}) {
  const endpoint = detail.endpoint;
  const sampleCount = sampleCountLabel(detail.endpoint.requests);
  return (
    <Drawer open direction="right" onOpenChange={(open) => !open && onClose()}>
      {/* Width lives in the stylesheet: the base drawer caps a right-side panel
          at sm:max-w-sm through a data-attribute variant, which outranks any
          plain width utility passed in here. */}
      <DrawerContent className="api-detail-drawer">
        <DrawerHeader className="api-detail-header api-endpoint-heading">
          <div className="flex flex-1 items-center gap-2">
            <MethodBadge method={endpoint.method} />
            <DrawerTitle className="truncate" title={endpoint.url}>
              {endpoint.url}
            </DrawerTitle>
            <DrawerDescription className="sr-only">
              {tr("只展示标准化 URL 和安全上下文")}
            </DrawerDescription>
            <Button
              variant="ghost"
              size="icon"
              aria-label={tr("复制接口地址")}
              onClick={() =>
                void writeClipboardText(endpoint.url).then(
                  () => toast.success(tr("已复制接口地址")),
                  () => toast.error(tr("复制失败")),
                )
              }
            >
              <CopyIcon className="size-4" />
            </Button>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" className="api-detail-info" aria-label={tr("查看隐私说明")}>
                    <InfoIcon aria-hidden="true" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={8}>
                  {tr(
                    "不含 query、body 和 Cookie；请求头与请求/响应体仅在项目为该 API 开启采集后才有，并在 3 天后删除。",
                  )}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
          <DrawerClose asChild>
            <Button size="icon" variant="ghost" aria-label={tr("关闭详情")}>
              <XIcon />
            </Button>
          </DrawerClose>
        </DrawerHeader>
        <Tabs defaultValue="trend" className="api-detail-tabs">
          <TabsList variant="line" aria-label={tr("端点详情分区")} className="api-detail-tablist">
            <TabsTrigger value="trend">
              <ChartLineIcon aria-hidden="true" />
              {tr("趋势")}
            </TabsTrigger>
            <TabsTrigger value="samples">
              <ListIcon aria-hidden="true" />
              {tr("请求样本")}
              {sampleCount ? <span className="api-detail-tab-count">{sampleCount}</span> : null}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="trend" className="api-detail-body">
            <section className="api-detail-metrics">
              <Metric
                label={tr("请求")}
                value={Math.round(detail.endpoint.estimated).toLocaleString(formatLocale)}
                note={sampledNote(endpoint)}
              />
              <Metric
                label={tr("失败率")}
                value={formatAPIFailureRate(endpoint)}
                note={tr("{0} 次失败", endpoint.failures)}
                level={apiFailureLevel(apiFailureRate(endpoint))}
              />
              <Metric
                label="P95"
                value={formatAPIDuration(detail.endpoint.p95)}
                note={
                  detail.endpoint.sufficient ? undefined : tr("样本少于 {0}", minimumAPISamples)
                }
              />
              <Metric label="P50" value={formatAPIDuration(endpoint.p50)} />
              <Metric label="P75" value={formatAPIDuration(endpoint.p75)} />
              <Metric
                label={tr("响应大小 P50")}
                value={formatAPIBytes(detail.payload.p50)}
                note={
                  detail.payload.samples
                    ? `P95 ${formatAPIBytes(detail.payload.p95)}`
                    : tr("无 content-length")
                }
              />
            </section>
            <ApiCharts trend={detail.trend} range={range} scope={tr("该 endpoint")} />
            {/* Two bar lists of similar height, paired so the wide panel is not
              one long single column. */}
            <section className="api-detail-section api-detail-section--paired">
              <StatusBreakdown statuses={detail.statuses} />
              <p className="api-detail-note">
                {tr("失败率只计入 5xx 与网络类错误；")}
                {detail.endpoint.clientErrors.toLocaleString(formatLocale)}
                {tr(" 次 4xx 单独列出。")}
              </p>
            </section>
            <section className="api-detail-section api-detail-section--paired">
              <h3>{tr("延迟分布")}</h3>
              <LatencyHistogram buckets={detail.latency} />
            </section>
            <section className="api-detail-section">
              <h3>{tr("影响分析")}</h3>
              <DimensionBreakdown dimensions={detail.dimensions} endpoint={detail.endpoint} />
            </section>
            <section className="api-detail-section">
              <h3>{tr("关联页面")}</h3>
              <div className="api-route-facets">
                {!detail.routes.length && <p className="api-detail-note">{tr("暂无页面记录")}</p>}
                {detail.routes.map((route) => (
                  <p key={route.route}>
                    <code title={route.route}>{route.route}</code>
                    <span>
                      {route.requests.toLocaleString(formatLocale)}
                      {tr(" 请求")}
                    </span>
                    <strong data-level={apiFailureLevel(apiFailureRate(route))}>
                      {route.failures.toLocaleString(formatLocale)}
                      {tr(" 失败")}
                    </strong>
                    <span data-level={apiFailureLevel(apiFailureRate(route))}>
                      {formatAPIFailureRate(route)}
                    </span>
                  </p>
                ))}
              </div>
            </section>
          </TabsContent>
          <TabsContent value="samples" className="api-detail-body api-detail-body--samples">
            <ApiSamples filters={filters} endpoint={detail.endpoint} projectId={projectId} />
          </TabsContent>
        </Tabs>
      </DrawerContent>
    </Drawer>
  );
}

/**
 * Exact status codes separate problems the aggregate 4xx/5xx split hides: a
 * burst of 429 and a burst of 404 need completely different responses.
 */
function StatusBreakdown({ statuses }: { statuses: Detail["statuses"] }) {
  const [errorsOnly, setErrorsOnly] = useState(false);
  const shown = errorsOnly ? statuses.filter((item) => statusTone(item) !== "ok") : statuses;
  const total = shown.reduce((sum, item) => sum + item.requests, 0);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-1">
        <h3 className="text-sm font-semibold">{tr("响应状态码")}</h3>
        <div className="tabs tabs-box tabs-xs" role="group" aria-label={tr("状态码范围")}>
          {[false, true].map((flag) => (
            <button
              key={String(flag)}
              className={errorsOnly === flag ? "tab tab-active" : "tab"}
              aria-pressed={errorsOnly === flag}
              onClick={() => setErrorsOnly(flag)}
            >
              {flag ? tr("仅异常") : tr("全部")}
            </button>
          ))}
        </div>
      </div>
      {errorsOnly && total > 0 ? (
        <p className="api-detail-note">{tr("占所有异常响应的比例")}</p>
      ) : null}
      {!total ? (
        <p className="api-detail-note">
          {errorsOnly ? tr("没有异常响应") : tr("当前范围没有状态码样本。")}
        </p>
      ) : (
        <ul className="api-status-breakdown" aria-label={tr("响应状态码分布")}>
          {shown.map((item) => (
            <li key={`${item.status}:${item.failure ?? ""}`} data-tone={statusTone(item)}>
              <span>
                {item.status ||
                  (item.failure === "network" ? tr("网络错误") : failureLabel(item.failure)) ||
                  tr("无响应")}
              </span>
              <i style={{ width: `${(item.requests / total) * 100}%` }} />
              <b>{item.requests.toLocaleString(formatLocale)}</b>
              <em>{formatAPIPercent((item.requests / total) * 100, 1)}</em>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function statusTone(item: Detail["statuses"][number]) {
  if (!item.status) return "network";
  if (item.status >= 500) return "server";
  if (item.status >= 400) return "client";
  return "ok";
}

function LatencyHistogram({ buckets }: { buckets: Detail["latency"] }) {
  if (!buckets.some((b) => b.requests > 0))
    return <p className="api-detail-note">{tr("当前范围没有延迟样本。")}</p>;
  const maximum = Math.max(...buckets.map((bucket) => bucket.requests));
  const total = buckets.reduce((sum, bucket) => sum + bucket.requests, 0);
  return (
    <ul className="api-latency-histogram" aria-label={tr("延迟分布")}>
      {buckets.map((bucket) => (
        <li
          key={bucket.fromMs}
          data-level={
            bucket.fromMs >= 2000 ? "danger" : bucket.fromMs >= 1000 ? "warning" : "normal"
          }
        >
          <span>{formatAPILatencyBucket(bucket)}</span>
          <i hidden={!bucket.requests} style={{ width: `${(bucket.requests / maximum) * 100}%` }} />
          <b>{bucket.requests.toLocaleString(formatLocale)}</b>
          <em>{formatAPIPercent((bucket.requests / total) * 100, 1)}</em>
        </li>
      ))}
    </ul>
  );
}

const dimensionTabs = [
  { key: "browsers", label: tr("浏览器") },
  { key: "operatingSystems", label: tr("操作系统") },
  { key: "devices", label: tr("设备") },
  { key: "countries", label: tr("国家") },
  { key: "releases", label: tr("版本") },
] as const;

/**
 * Compares each segment's P95 and failure rate against the endpoint baseline so
 * a regression confined to one browser or release stands out.
 */
function DimensionBreakdown({
  dimensions,
  endpoint,
}: {
  dimensions: Detail["dimensions"];
  endpoint: Detail["endpoint"];
}) {
  const available = dimensionTabs.filter((tab) => dimensions[tab.key].length > 0);
  const [active, setActive] = useState<(typeof dimensionTabs)[number]["key"]>("browsers");
  if (!available.length) {
    return <p className="api-detail-note">{tr("当前范围没有可下钻的维度样本。")}</p>;
  }
  const selected = available.find((tab) => tab.key === active) ?? available[0];
  const facets = dimensions[selected.key];
  const baseline = endpoint.p95;
  return (
    <div className="api-dimensions">
      <div
        className="api-dimension-tabs tabs tabs-border tabs-sm"
        role="group"
        aria-label={tr("下钻维度")}
      >
        {available.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={tab.key === selected.key ? "tab tab-active" : "tab"}
            aria-pressed={tab.key === selected.key}
            onClick={() => setActive(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div className="h-60 overflow-auto overscroll-contain" key={selected.key}>
        <Table className="table-pin-rows">
          <TableHeader>
            <TableRow>
              <TableHead>{selected.label}</TableHead>
              <TableHead>{tr("请求")}</TableHead>
              <TableHead>{tr("失败率")}</TableHead>
              <TableHead>P95</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {facets.map((facet) => {
              const rate = apiFailureRate(facet);
              const slower = baseline !== null && facet.p95 !== null && facet.p95 > baseline * 1.25;
              return (
                <TableRow key={facet.value}>
                  <TableCell>
                    {selected.key === "countries" ? countryLabel(facet.value) : facet.value}
                  </TableCell>
                  <TableCell>{facet.requests.toLocaleString(formatLocale)}</TableCell>
                  <TableCell>
                    <span data-level={apiFailureLevel(rate)}>{formatAPIFailureRate(facet)}</span>
                  </TableCell>
                  <TableCell>
                    <span data-slower={slower}>{formatAPIDuration(facet.p95)}</span>
                    {slower ? <small>{tr("高于整体 P95")}</small> : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export function MethodBadge({ method }: { method: string }) {
  return (
    <Badge variant="outline" className={`method-badge method-${method.toLowerCase()}`}>
      {method}
    </Badge>
  );
}
function Metric({
  label,
  value,
  note,
  level,
}: {
  label: string;
  value: string;
  note?: string;
  level?: string;
}) {
  return (
    <div>
      <span>{label}</span>
      <strong data-level={level}>{value}</strong>
      {note ? <em>{note}</em> : null}
    </div>
  );
}
