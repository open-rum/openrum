import { tr } from "@/i18n/issues";
import { locale } from "@/i18n";
import { ChevronDownIcon, FileWarningIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { releaseUploadPath } from "@/features/releases/releaseLinks";
import type { EventDetail } from "@/lib/api/issues";
import { docsUrl } from "@/lib/docs";
import { needsSourceMapGuidance, sourceMapFailureLabel } from "./sourceMapFailures";

const REMAP_WINDOW_DAYS = 7;

/**
 * Next step for an unmapped or partially mapped stack: upload maps for this exact release and
 * dist, or set `release` in the SDK when the event has none.
 */
export function SourceMapGuidance({ event }: { event: EventDetail }) {
  if (!needsSourceMapGuidance(event)) return null;
  const mapped = event.mappedStack;
  const release = event.release?.trim();
  const dist = event.dist?.trim() ?? "";
  const reason =
    sourceMapFailureLabel(mapped?.failure) ??
    sourceMapFailureLabel(mapped?.frames.find((frame) => frame.failure)?.failure);

  if (!release || mapped?.failure === "missing_release") {
    return (
      <div className="stack-guidance" role="note" aria-label={tr("Source Map 下一步")}>
        <details>
          <summary>
            <FileWarningIcon aria-hidden="true" />
            <strong>{tr("事件没有 release，无法匹配 Source Map")}</strong>
            <ChevronDownIcon aria-hidden="true" />
          </summary>
          <p>
            {tr("在 SDK 的 ")}
            <code>init()</code>
            {tr(" 中设置")} <code>release</code>
            {tr("（如需区分构建再设置")} <code>dist</code>
            {tr("），并在构建时用相同的值上传 Source Map。")}
          </p>
        </details>
        <Button asChild variant="ghost" size="sm">
          <a href={docsUrl("sdk/source-maps/", locale)} target="_blank" rel="noreferrer">
            {tr("查看配置说明")}
          </a>
        </Button>
      </div>
    );
  }

  const unmappedFrame = mapped?.frames.find((frame) => !frame.original && frame.url);
  const sampleFrame = unmappedFrame
    ? {
        url: unmappedFrame.url,
        line: String(unmappedFrame.line),
        column: String(unmappedFrame.column),
      }
    : undefined;

  const title = dist
    ? tr("为版本 {0}（dist {1}）上传 Source Map", release, dist)
    : tr("为版本 {0} 上传 Source Map", release);
  return (
    <div className="stack-guidance" role="note" aria-label={tr("Source Map 下一步")}>
      <details>
        <summary title={title}>
          <FileWarningIcon aria-hidden="true" />
          <strong>
            {mapped?.status === "partial" ? tr("部分还原") : tr("未还原")} · {release}
            {dist ? ` (${dist})` : ""}
          </strong>
          <ChevronDownIcon aria-hidden="true" />
        </summary>
        <strong>{title}</strong>
        <p>
          {mapped
            ? mapped.status === "partial"
              ? tr("部分调用帧未能还原{0}。", reason ? `${tr("：")}${reason}` : "")
              : tr("堆栈未能还原{0}。", reason ? `${tr("：")}${reason}` : "")
            : tr("这个事件还没有还原结果。")}
          {tr("上传后，近 ")}
          {REMAP_WINDOW_DAYS}
          {tr(" 天内该版本的错误会自动重新还原，刷新本页即可查看。")}
        </p>
      </details>
      <Button asChild variant="ghost" size="sm">
        <a href={releaseUploadPath(event.projectId, release, dist, sampleFrame)}>
          {tr("上传 Source Map")}
        </a>
      </Button>
    </div>
  );
}
