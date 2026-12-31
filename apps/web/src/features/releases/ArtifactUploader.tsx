import { tr } from "@/i18n/releases";
import { useState, type DragEvent } from "react";
import { FileUpIcon, FolderUpIcon, RefreshCwIcon, UploadCloudIcon, XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import type { SDKPlatform } from "@/lib/api/projects";
import type { Release } from "@/lib/api/releases";
import { formatBytes } from "./format";
import { getSymbolProfile } from "./symbolProfile";
import {
  artifactNameFor,
  normalizeUrlPrefix,
  selectedFilesFrom,
  type summarizeUploads,
  type SelectedFile,
  type UploadItem,
  type UploadStatus,
} from "./uploadQueue";
import { useArtifactUpload } from "./useArtifactUpload";

const EXAMPLE_PATH = "assets/index-abc123.js.map";

const statusLabels: Record<UploadStatus, string> = {
  waiting: tr("等待中"),
  hashing: tr("计算校验和"),
  uploading: tr("上传中"),
  verifying: tr("服务端校验"),
  ready: tr("可用"),
  skipped: tr("已跳过（内容相同）"),
  failed: tr("失败"),
};

export function ArtifactUploader({
  projectId,
  release,
  sdkPlatform,
  disabledReason,
  maxBytes,
  remapWindowDays,
}: {
  projectId: string;
  release: Release;
  sdkPlatform?: SDKPlatform;
  /** Set when uploads cannot work (e.g. storage not configured); disables the pickers. */
  disabledReason?: string;
  maxBytes?: number;
  remapWindowDays: number;
}) {
  const [target, setTarget] = useState<SDKPlatform>("react-native");
  const profile = getSymbolProfile(sdkPlatform === "react-native" ? target : sdkPlatform);
  const [prefix, setPrefix] = useState("");
  const [dragging, setDragging] = useState(false);
  const [selection, setSelection] = useState<{ files: SelectedFile[]; ignored: number }>();
  const upload = useArtifactUpload(projectId, release.id, maxBytes, profile.artifactType);
  const started = upload.items.length > 0;
  const disabled = Boolean(disabledReason) || upload.busy;
  const normalizedPrefix = normalizeUrlPrefix(prefix);
  const maxMiB = Math.floor((maxBytes ?? 64 * 1024 * 1024) / 1024 / 1024);

  function pick(list: FileList | null) {
    if (!list?.length) return;
    upload.clear();
    setSelection(selectedFilesFrom(list, profile.extensions));
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (disabled) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!dragging) setDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDragging(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    pick(event.dataTransfer.files);
  }

  return (
    <section className="flex flex-col gap-4" aria-label={profile.uploadSectionAriaLabel}>
      {sdkPlatform === "react-native" ? (
        <NativeSelect
          className="select-sm"
          aria-label="Debug artifact"
          value={target}
          disabled={upload.busy}
          onChange={(event) => {
            setTarget(event.target.value as SDKPlatform);
            setSelection(undefined);
            setPrefix("");
            upload.clear();
          }}
        >
          <option value="react-native">JavaScript · Hermes / Metro</option>
          <option value="android">Android · R8 / ProGuard</option>
          <option value="ios">iOS · dSYM</option>
        </NativeSelect>
      ) : null}
      {profile.needsUrlPrefix ? (
        <Field>
          <FieldLabel htmlFor="artifact-url-prefix">{tr("URL 路径前缀")}</FieldLabel>
          <Input
            id="artifact-url-prefix"
            value={prefix}
            placeholder={tr("例如 static/app/，站点根目录留空")}
            disabled={upload.busy}
            onChange={(event) => setPrefix(event.target.value)}
          />
          <FieldDescription className="text-xs leading-5">
            {tr(
              "脚本 URL 中域名之后、构建目录之前的部分。匹配名 = 前缀 + 文件在构建目录中的相对路径，例如 脚本",
            )}{" "}
            <code className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs break-all text-base-content">
              https://cdn.example.com/{normalizedPrefix}assets/index-abc123.js
            </code>{" "}
            {tr("对应")}{" "}
            <code
              data-testid="artifact-name-example"
              className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs break-all text-base-content"
            >
              {artifactNameFor(EXAMPLE_PATH, prefix)}
            </code>
            {tr("。")}
          </FieldDescription>
        </Field>
      ) : null}

      <div
        className="flex flex-wrap items-center gap-4 rounded-box border border-dashed border-base-300 bg-base-200/50 p-4 transition-colors hover:border-primary/60 data-[dragging=true]:border-primary data-[dragging=true]:bg-primary/5"
        data-dragging={dragging ? "true" : undefined}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <UploadCloudIcon className="size-6 shrink-0 text-base-content/70" aria-hidden="true" />
        <span className="grid min-w-0 flex-1 gap-1">
          <strong className="text-sm font-medium text-base-content">{profile.dropTitle}</strong>
          <small className="text-xs leading-5 text-base-content/70">
            {profile.dropHint(maxMiB)}
          </small>
          {disabledReason ? <small className="text-xs text-warning">{disabledReason}</small> : null}
        </span>
        <div className="flex flex-wrap gap-2">
          {profile.allowFolder ? (
            <Button asChild variant="outline" size="sm" aria-disabled={disabled || undefined}>
              <label className={disabled ? "pointer-events-none opacity-50" : "cursor-pointer"}>
                <FolderUpIcon />
                {tr("选择文件夹")}
                <input
                  className="sr-only"
                  type="file"
                  aria-label={tr("选择构建目录")}
                  disabled={disabled}
                  ref={(node) => node?.setAttribute("webkitdirectory", "")}
                  onChange={(event) => {
                    pick(event.currentTarget.files);
                    event.currentTarget.value = "";
                  }}
                />
              </label>
            </Button>
          ) : null}
          <Button asChild variant="outline" size="sm" aria-disabled={disabled || undefined}>
            <label className={disabled ? "pointer-events-none opacity-50" : "cursor-pointer"}>
              <FileUpIcon />
              {tr("选择文件")}
              <input
                className="sr-only"
                type="file"
                multiple={profile.kind === "web"}
                accept={profile.inputAccept}
                aria-label={profile.selectFileAriaLabel}
                disabled={disabled}
                onChange={(event) => {
                  pick(event.currentTarget.files);
                  event.currentTarget.value = "";
                }}
              />
            </label>
          </Button>
        </div>
      </div>

      {selection ? (
        <div className="flex flex-col gap-3">
          <header className="flex flex-wrap items-center justify-between gap-2 text-sm text-base-content/80">
            <p>
              {started ? (
                <UploadSummary summary={upload.summary} />
              ) : (
                profile.selectedFilesText(selection.files.length)
              )}
              {selection.ignored ? profile.ignoredFilesText(selection.ignored) : ""}
            </p>
            <div className="flex items-center gap-2">
              {!started ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={disabled || !selection.files.length}
                  onClick={() => void upload.start(selection.files, prefix)}
                >
                  <UploadCloudIcon />
                  {tr("上传 ")}
                  {tr("{0} 个文件", selection.files.length)}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={upload.busy}
                onClick={() => {
                  upload.clear();
                  setSelection(undefined);
                }}
              >
                <XIcon />
                {started ? tr("清空结果") : tr("取消")}
              </Button>
            </div>
          </header>
          <ol
            className="max-h-90 divide-y divide-base-300 overflow-y-auto rounded-box border border-base-300 bg-base-100"
            aria-label={tr("上传队列")}
          >
            {started
              ? upload.items.map((item) => (
                  <UploadRow
                    key={item.id}
                    item={item}
                    onReplace={() => void upload.replace(item)}
                    replaceDisabled={Boolean(disabledReason)}
                  />
                ))
              : selection.files.map((file) => (
                  <li
                    key={file.relativePath}
                    className="flex flex-col items-start justify-between gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3"
                  >
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <code className="font-mono text-xs break-all text-base-content">
                        {artifactNameFor(file.relativePath, prefix)}
                      </code>
                      <small className="text-xs text-base-content/70">
                        {formatBytes(file.file.size)}
                      </small>
                    </div>
                    <Badge variant="secondary">{tr("待上传")}</Badge>
                  </li>
                ))}
          </ol>
          {started && !upload.busy && (upload.summary.ready || upload.summary.skipped) ? (
            <p className="text-xs leading-5 text-base-content/70">
              {tr(
                "已上传。近 {0} 天内版本 {1}{2}未能还原的错误会自动重新还原。",
                remapWindowDays,
                release.version,
                release.dist ? `${tr("（")}dist ${release.dist}${tr("）")}` : " ",
              )}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function UploadSummary({ summary }: { summary: ReturnType<typeof summarizeUploads> }) {
  return (
    <span role="status">
      {summary.active ? tr("正在处理 {0} 个文件 · ", summary.active) : tr("上传结束 · ")}
      {tr("可用")} {summary.ready}
      {tr("，跳过 ")}
      {summary.skipped}
      {tr("，失败")} {summary.failed}
    </span>
  );
}

function UploadRow({
  item,
  onReplace,
  replaceDisabled,
}: {
  item: UploadItem;
  onReplace: () => void;
  replaceDisabled: boolean;
}) {
  const percent = Math.round(item.progress * 100);
  return (
    <li
      data-status={item.status}
      className="flex flex-col items-start justify-between gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3"
    >
      <div className="grid min-w-0 flex-1 gap-1">
        <code className="font-mono text-xs break-all text-base-content">{item.artifactName}</code>
        <small className="text-xs text-base-content/70">{formatBytes(item.file.size)}</small>
        {item.status === "uploading" ? (
          <Progress value={percent} aria-label={tr("{0} 上传进度", item.artifactName)} />
        ) : null}
        {item.error ? (
          <p className="text-xs leading-5 whitespace-normal text-error">{item.error.message}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Badge
          variant={
            item.status === "ready"
              ? "success"
              : item.status === "failed"
                ? "destructive"
                : item.status === "skipped"
                  ? "secondary"
                  : "outline"
          }
        >
          {statusLabels[item.status]}
          {item.status === "uploading" ? ` ${percent}%` : ""}
        </Badge>
        {item.error?.canReplace ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={replaceDisabled}
            onClick={onReplace}
          >
            <RefreshCwIcon />
            {tr("替换")}
          </Button>
        ) : null}
      </div>
    </li>
  );
}
