import { tr } from "@/i18n/releases";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { HoldButton } from "@/components/ui/hold-button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { SDKPlatform } from "@/lib/api/projects";
import {
  deleteArtifact,
  deleteRelease,
  listArtifacts,
  type Release,
  type SourceMapStatus,
} from "@/lib/api/releases";
import { ArtifactStatus } from "./ArtifactStatus";
import { formatDateTime } from "./format";
import { ArtifactUploader } from "./ArtifactUploader";
import { formatBytes } from "./format";
import { OBJECT_STORAGE_SETTINGS_PATH } from "./releaseLinks";
import { ReleaseCountBadge } from "./ReleaseList";
import { getSymbolProfile } from "./symbolProfile";

export function ReleaseArtifactsCard({
  projectId,
  sdkPlatform,
  release,
  status,
  instanceAdmin,
  onDeleted,
}: {
  projectId: string;
  sdkPlatform?: SDKPlatform;
  release: Release;
  status?: SourceMapStatus;
  instanceAdmin: boolean;
  onDeleted: (release: Release) => void;
}) {
  const profile = getSymbolProfile(sdkPlatform);
  const client = useQueryClient();
  const artifactsKey = ["artifacts", projectId, release.id];
  const artifacts = useQuery({
    queryKey: artifactsKey,
    queryFn: ({ signal }) => listArtifacts(projectId, release.id, signal),
  });
  const removeArtifact = useMutation({
    mutationFn: (artifactId: string) => deleteArtifact(projectId, release.id, artifactId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: artifactsKey });
      void client.invalidateQueries({ queryKey: ["releases", projectId] });
    },
  });
  const removeRelease = useMutation({
    mutationFn: () => deleteRelease(projectId, release.id),
    onSuccess: () => {
      toast.success(profile.deletedReleaseToast(release.version));
      client.removeQueries({ queryKey: artifactsKey });
      void client.invalidateQueries({ queryKey: ["releases", projectId] });
      onDeleted(release);
    },
  });
  const storage = status?.storage;
  // Working storage that refuses deletes. Uploads and mapping are unaffected, so this is a
  // quiet note beside the controls it concerns, not a warning for the page.
  const deleteLimited = storage === "ready" && status?.deleteAllowed === false;
  const disabledReason =
    storage === "not_configured"
      ? tr("实例尚未配置对象存储，暂时无法上传。")
      : storage === "unavailable"
        ? tr("对象存储暂不可用，恢复后再上传。")
        : undefined;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-1.5">
          <CardTitle className="flex flex-wrap items-center gap-2">
            <span>{release.version}</span>
            <Badge variant="outline">
              {release.dist ? `dist ${release.dist}` : tr("默认 dist")}
            </Badge>
          </CardTitle>
          <CardDescription className="flex flex-wrap items-center gap-2">
            <ReleaseCountBadge release={release} sdkPlatform={sdkPlatform} />
            {deleteLimited ? <DeleteLimitedBadge /> : null}
            {release.commitSha ? (
              <code className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs text-base-content">
                {release.commitSha}
              </code>
            ) : null}
            <time dateTime={release.deployedAt ?? release.createdAt}>
              {release.deployedAt ? tr("部署于 ") : tr("登记于 ")}
              {formatDateTime(release.deployedAt ?? release.createdAt)}
            </time>
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <ArtifactUploader
          key={release.id}
          projectId={projectId}
          sdkPlatform={sdkPlatform}
          release={release}
          disabledReason={disabledReason}
          maxBytes={status?.maxArtifactBytes}
          remapWindowDays={status?.remapWindowDays ?? 7}
        />

        {artifacts.isLoading ? <Skeleton className="h-40" /> : null}
        {artifacts.error ? (
          <p className="text-sm text-error" role="alert">
            {tr("Source Map 列表加载失败：")}
            {artifacts.error.message}
          </p>
        ) : null}
        {artifacts.data?.artifacts.length ? (
          <Table aria-label={tr("已上传的 Source Map")}>
            <TableHeader>
              <TableRow>
                <TableHead>{tr("匹配名")}</TableHead>
                <TableHead>{tr("大小")}</TableHead>
                <TableHead>{tr("状态")}</TableHead>
                <TableHead className="text-right">{tr("操作")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {artifacts.data.artifacts.map((artifact) => (
                <TableRow key={artifact.id}>
                  <TableCell className="max-w-md">
                    <code
                      className="block truncate font-mono text-xs"
                      title={artifact.artifactName}
                    >
                      {artifact.artifactName}
                    </code>
                    {artifact.status === "failed" && artifact.errorMessage ? (
                      <p className="mt-1 text-xs leading-5 whitespace-normal text-error">
                        {artifact.errorMessage}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-base-content/70 tabular-nums">
                    {formatBytes(artifact.sizeBytes)}
                  </TableCell>
                  <TableCell>
                    <ArtifactStatus status={artifact.status} />
                  </TableCell>
                  <TableCell className="text-right">
                    <HoldButton
                      size="sm"
                      icon={<Trash2Icon />}
                      doneLabel={tr("已删除")}
                      disabled={removeArtifact.isPending}
                      aria-label={tr("长按删除 {0}", artifact.artifactName)}
                      onHold={() => removeArtifact.mutate(artifact.id)}
                    >
                      {tr("长按删除")}
                    </HoldButton>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
        {artifacts.data && !artifacts.data.artifacts.length ? (
          <p className="rounded-box border border-dashed border-base-300 px-4 py-6 text-center text-sm text-base-content/70">
            {profile.emptyArtifactLabel}
          </p>
        ) : null}
        {removeArtifact.error ? (
          <p className="text-sm text-error" role="alert">
            {removeArtifact.error.message}
          </p>
        ) : null}

        <div className="flex flex-col gap-4 border-t border-base-300 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-medium text-base-content">{tr("删除版本")}</h3>
            <p className="text-xs leading-5 text-base-content/70">
              {tr("删除版本记录和全部 Source Map 文件；已上报的原始堆栈会保留。")}
            </p>
            {deleteLimited ? (
              <p className="text-xs leading-5 text-base-content/70">
                {tr("当前存储没有删除权限，存储桶中的文件会保留。")}
                {instanceAdmin ? (
                  <>
                    {" "}
                    <a className="link" href={OBJECT_STORAGE_SETTINGS_PATH}>
                      {tr("检查对象存储设置")}
                    </a>
                  </>
                ) : (
                  tr("如需开启删除，请联系实例管理员。")
                )}
              </p>
            ) : null}
            {removeRelease.error ? (
              <p className="mt-1 text-sm text-error" role="alert">
                {removeRelease.error.message}
              </p>
            ) : null}
          </div>
          <HoldButton
            icon={<Trash2Icon />}
            doneIcon={<Trash2Icon />}
            doneLabel={removeRelease.isPending ? tr("正在删除…") : tr("已删除")}
            disabled={removeRelease.isPending}
            aria-label={tr("长按删除版本 {0}", release.version)}
            onHold={() => removeRelease.mutate()}
          >
            {tr("长按删除版本")}
          </HoldButton>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * "删除受限" in the system settings' wording, in the warning colour but as a badge, not a banner:
 * the whole story is one hover or focus away.
 */
function DeleteLimitedBadge() {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="warning" className="gap-1" tabIndex={0}>
            <TriangleAlertIcon aria-hidden="true" />
            {tr("删除受限")}
          </Badge>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={8}>
          {tr(
            "上传和堆栈还原不受影响。删除文件或版本只移除记录，存储桶里的文件会保留，需要自行清理，或配置生命周期规则。",
          )}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
