import { tr } from "@/i18n/issues";
import { locale } from "@/i18n";
import { ChevronDownIcon, FileWarningIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { releaseUploadPath } from "@/features/releases/releaseLinks";
import { getSymbolProfile, supportsDebugArtifacts } from "@/features/releases/symbolProfile";
import type { EventDetail } from "@/lib/api/issues";
import type { SDKPlatform } from "@/lib/api/projects";
import { docsUrl } from "@/lib/docs";
import { needsSourceMapGuidance, sourceMapFailureLabel } from "./sourceMapFailures";

const REMAP_WINDOW_DAYS = 7;

/**
 * Next step for an unmapped or partially mapped stack: upload debug symbols (Source Map,
 * ProGuard mapping, or dSYM) for this exact release and dist, or set `release` in the SDK.
 */
export function SourceMapGuidance({
  event,
  sdkPlatform,
}: {
  event: EventDetail;
  sdkPlatform?: SDKPlatform;
}) {
  if (!supportsDebugArtifacts(sdkPlatform) || !needsSourceMapGuidance(event)) return null;
  const platform =
    sdkPlatform === "react-native" && event.errorMechanism?.startsWith("rn.android.")
      ? "android"
      : sdkPlatform === "react-native" && event.errorMechanism?.startsWith("rn.ios.")
        ? "ios"
        : sdkPlatform;
  const profile = getSymbolProfile(platform);
  const artifactLabel = profile.artifactLabel;
  const mapped = event.mappedStack;
  const release = event.release?.trim();
  const dist = event.dist?.trim() ?? "";
  const reason =
    sourceMapFailureLabel(mapped?.failure) ??
    sourceMapFailureLabel(mapped?.frames.find((frame) => frame.failure)?.failure);

  if (!release || mapped?.failure === "missing_release") {
    return (
      <div className="stack-guidance" role="note" aria-label={tr("{0} 下一步", artifactLabel)}>
        <details>
          <summary>
            <FileWarningIcon aria-hidden="true" />
            <strong>{tr("事件没有 release，无法匹配 {0}", artifactLabel)}</strong>
            <ChevronDownIcon aria-hidden="true" />
          </summary>
          <p>
            {profile.kind === "react-native" ? (
              <>
                {tr("在 SDK 的 ")}
                <code>init()</code>
                {tr(" 中设置")} <code>release</code>
                {tr(" 与按系统区分的")} <code>dist</code>
                {tr("（如 ios-142 / android-142），并使用相同值上传 Hermes 合成后的 .map 文件。")}
              </>
            ) : (
              <>
                {tr("在 SDK 的 ")}
                <code>init()</code>
                {tr(" 中设置")} <code>release</code>
                {tr("（如需区分构建再设置")} <code>dist</code>
                {tr("），并在构建时用相同的值上传 {0}。", artifactLabel)}
              </>
            )}
          </p>
        </details>
        <Button asChild variant="ghost" size="sm">
          <a href={docsUrl(profile.docsPath, locale)} target="_blank" rel="noreferrer">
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
    ? tr("为版本 {0}（dist {1}）上传 {2}", release, dist, artifactLabel)
    : tr("为版本 {0} 上传 {1}", release, artifactLabel);
  return (
    <div className="stack-guidance" role="note" aria-label={tr("{0} 下一步", artifactLabel)}>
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
          {profile.kind === "react-native"
            ? tr(
                "请确保上传的是 Hermes 合成后的最终 .map（勿传原始 Metro .map），且 --dist 与对应平台一致。",
              )
            : profile.kind === "wechat-miniprogram"
              ? tr(
                  "请确保上传的是与该线上版本一致的主包与分包 .map 目录（支持 miniprogram-ci 导出的 __APP__/ 结构）。",
                )
              : ""}
          {tr("上传后，近 ")}
          {REMAP_WINDOW_DAYS}
          {tr(" 天内该版本的错误会自动重新还原，刷新本页即可查看。")}
        </p>
      </details>
      <Button asChild variant="ghost" size="sm">
        <a href={releaseUploadPath(event.projectId, release, dist, sampleFrame)}>
          {tr("上传 {0}", artifactLabel)}
        </a>
      </Button>
    </div>
  );
}
