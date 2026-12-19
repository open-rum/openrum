import { Input } from "@/components/ui/input";
import { tr } from "@/i18n/releases";
import { SearchIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { SDKPlatform } from "@/lib/api/projects";
import type { Release } from "@/lib/api/releases";
import { getSymbolProfile } from "./symbolProfile";

export function ReleaseCountBadge({
  release,
  sdkPlatform,
}: {
  release: Release;
  sdkPlatform?: SDKPlatform;
}) {
  const profile = getSymbolProfile(sdkPlatform);
  if (!release.artifactCount) return <Badge variant="secondary">{profile.emptyReleaseBadge}</Badge>;
  const complete = release.readyCount === release.artifactCount;
  return (
    <Badge
      variant={complete ? "success" : "warning"}
      aria-label={tr("{0} 个可用，共 {1} 个文件", release.readyCount, release.artifactCount)}
    >
      {release.readyCount}/{release.artifactCount}
      {tr(" 可用")}
    </Badge>
  );
}

export function ReleaseList({
  releases,
  sdkPlatform,
  selectedId,
  onSelect,
  search,
  onSearchChange,
  loading,
  hasMore,
  loadingMore,
  onLoadMore,
}: {
  releases: Release[];
  sdkPlatform?: SDKPlatform;
  selectedId?: string;
  onSelect: (release: Release) => void;
  search: string;
  onSearchChange: (value: string) => void;
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}) {
  const profile = getSymbolProfile(sdkPlatform);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{tr("版本")}</CardTitle>
        <CardDescription>{profile.releaseListDescription}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Input
          leading={
            <SearchIcon className="size-4 shrink-0 text-base-content/60" aria-hidden="true" />
          }
          type="search"
          aria-label={tr("搜索版本")}
          placeholder={tr("按版本号搜索")}
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
        />
        {loading ? <Skeleton className="h-48" /> : null}
        {!loading && !releases.length ? (
          <p className="rounded-box border border-dashed border-base-300 px-4 py-6 text-center text-sm text-base-content/70">
            {search.trim()
              ? tr("没有包含“{0}”的版本。", search.trim())
              : tr(
                  "还没有登记任何版本。先登记与 SDK 一致的 release，再上传构建产生的隐藏 Source Map。",
                )}
          </p>
        ) : null}
        {releases.length ? (
          <div
            className="max-h-72 divide-y divide-base-300 overflow-y-auto rounded-box border border-base-300 lg:max-h-[calc(100dvh-20rem)]"
            aria-label={tr("版本列表")}
          >
            {releases.map((release) => {
              const active = release.id === selectedId;
              return (
                <button
                  type="button"
                  key={release.id}
                  aria-current={active ? "true" : undefined}
                  className={cn(
                    "grid w-full min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-base-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50",
                    active ? "bg-base-200 font-medium" : "bg-base-100",
                  )}
                  onClick={() => onSelect(release)}
                >
                  <span className="grid min-w-0 gap-0.5">
                    <strong className="truncate text-sm font-medium text-base-content">
                      {release.version}
                    </strong>
                    <small className="text-xs font-normal text-base-content/70">
                      {release.dist ? `dist ${release.dist}` : tr("默认 dist")}
                    </small>
                  </span>
                  <ReleaseCountBadge release={release} />
                </button>
              );
            })}
          </div>
        ) : null}
        {hasMore ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-center"
            disabled={loadingMore}
            onClick={onLoadMore}
          >
            {loadingMore ? tr("加载中…") : tr("加载更多")}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
