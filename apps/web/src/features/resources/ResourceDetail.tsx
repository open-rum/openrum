import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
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
import {
  formatResourceBytes,
  formatResourceDuration,
  formatResourcePercent,
  getResourceSamples,
  resourceFailurePercent,
  resourceTypeLabel,
  type ResourceFilters,
  type ResourceRow,
  type ResourceSample,
  type ResourceSampleKind,
} from "@/lib/api/resources";
import { sessionDetailHref } from "@/lib/api/sessions";

const sampleKinds: { value: ResourceSampleKind; label: string }[] = [
  { value: "failed", label: "加载失败" },
  { value: "slow", label: "最慢加载" },
  { value: "recent", label: "最近加载" },
];

/** One resource's stored loads, opened from a table or overview row. */
export function ResourceDetail({
  filters,
  resource,
  row,
  onClose,
}: {
  filters: ResourceFilters;
  resource: { url: string; type: string };
  /** The resource's aggregates when it is on the current page of the list. */
  row?: ResourceRow;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<ResourceSampleKind>(
    row && row.failures === 0 ? "slow" : "failed",
  );
  const samples = useQuery({
    queryKey: [
      "resource-samples",
      filters.projectId,
      filters.from.toISOString(),
      filters.to.toISOString(),
      filters.environment,
      resource.type,
      resource.url,
      kind,
    ],
    queryFn: ({ signal }) => getResourceSamples(filters, resource, kind, signal),
  });
  return (
    <Drawer open direction="right" onOpenChange={(open) => !open && onClose()}>
      <DrawerContent className="api-detail-drawer">
        <DrawerHeader className="api-detail-header">
          <div>
            <span>
              <Badge variant="outline">{resourceTypeLabel(resource.type)}</Badge>
              {row ? (
                <Badge variant={row.failures ? "destructive" : "secondary"}>
                  {formatResourcePercent(resourceFailurePercent(row), 1)} 失败
                </Badge>
              ) : null}
            </span>
            <DrawerTitle className="break-all">{resource.url}</DrawerTitle>
            <DrawerDescription>
              {row
                ? `P75 ${formatResourceDuration(row.p75)} · P95 ${formatResourceDuration(row.p95)} · 平均传输 ${formatResourceBytes(row.avgTransferBytes)}`
                : "资源地址已去除 query、fragment 与构建哈希。"}
            </DrawerDescription>
          </div>
          <DrawerClose asChild>
            <Button size="icon" variant="ghost" aria-label="关闭详情">
              <XIcon />
            </Button>
          </DrawerClose>
        </DrawerHeader>
        <div className="grid gap-4 overflow-y-auto px-4 pb-6">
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
                    <TableHead>页面与环境</TableHead>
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

function SampleRow({ sample, projectId }: { sample: ResourceSample; projectId: string }) {
  const client = [
    sample.browser && `${sample.browser} ${sample.browserVersion ?? ""}`.trim(),
    sample.os,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <TableRow>
      <TableCell className="whitespace-nowrap tabular-nums">
        <a
          className="link link-hover"
          // The Session timeline lists no resource loads, so the link opens the Session at the time.
          href={sessionDetailHref(projectId, {
            sessionId: sample.sessionId,
            startedAt: sample.timestamp,
            endedAt: sample.timestamp,
          })}
          title="打开所在会话"
        >
          {new Date(sample.timestamp).toLocaleString()}
        </a>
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
      <TableCell className="apis-number">{formatResourceDuration(sample.durationMs)}</TableCell>
      <TableCell className="apis-number">{formatResourceBytes(sample.transferSize)}</TableCell>
      <TableCell className="min-w-0">
        <code className="block truncate text-xs" title={sample.pageUrl}>
          {sample.route || sample.pageUrl}
        </code>
        <small className="text-base-content/70">
          {[sample.environment, sample.release, client].filter(Boolean).join(" · ")}
        </small>
      </TableCell>
    </TableRow>
  );
}
