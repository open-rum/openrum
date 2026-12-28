import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { toast } from "sonner";
import { tr } from "@/i18n/settings";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AsyncError, AsyncLoading } from "@/components/ui/AsyncState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ConsoleLink } from "@/components/layout/ConsolePage";
import { canManageProjects, getProject } from "@/lib/api/projects";
import {
  getProjectReplaySettings,
  updateProjectReplaySettings,
  type ProjectReplaySettingsResponse,
  type ReplayPrivacyMode,
} from "@/lib/api/replays";
import { parseSelectorLines } from "@/features/sessions/replay/replaySync";
import { ProjectDataSettingsShell } from "./ProjectDataSettingsShell";

export function ProjectReplaySettingsRoute() {
  const { projectId } = useParams({ from: "/protected/settings/project/$projectId/replay" });
  const project = useQuery({
    queryKey: ["project", projectId],
    queryFn: ({ signal }) => getProject(projectId, signal),
  });
  const settingsQuery = useQuery({
    queryKey: ["project-replay-settings", projectId],
    queryFn: ({ signal }) => getProjectReplaySettings(projectId, signal),
  });

  return (
    <ProjectDataSettingsShell projectId={projectId} section="replay">
      {settingsQuery.isLoading ? (
        <AsyncLoading label={tr("正在加载会话回放设置…")} />
      ) : settingsQuery.error ? (
        <AsyncError
          error={settingsQuery.error}
          title={tr("无法加载会话回放设置")}
          remediation={tr("项目可能已被删除，或你已不在该组织中。")}
          onRetry={() => void settingsQuery.refetch()}
        />
      ) : settingsQuery.data ? (
        <ReplaySettingsForm
          projectId={projectId}
          initial={settingsQuery.data}
          canManage={project.data ? canManageProjects(project.data.role) : false}
        />
      ) : null}
    </ProjectDataSettingsShell>
  );
}

function ReplaySettingsForm({
  projectId,
  initial,
  canManage,
}: {
  projectId: string;
  initial: ProjectReplaySettingsResponse;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(initial.settings.enabled);
  const [sampleRatePercent, setSampleRatePercent] = useState(
    Math.round((initial.settings.errorSampleRate ?? 1) * 100),
  );
  const [privacyMode, setPrivacyMode] = useState<ReplayPrivacyMode>(
    initial.settings.privacyMode ?? "balanced",
  );
  const [blockMedia, setBlockMedia] = useState(initial.settings.blockMedia);
  const [preBuffer, setPreBuffer] = useState(initial.settings.preErrorBufferSeconds ?? 60);
  const [postCapture, setPostCapture] = useState(initial.settings.postErrorCaptureSeconds ?? 30);
  const [maxDuration, setMaxDuration] = useState(initial.settings.maxSessionDurationSeconds ?? 300);
  const [maskText, setMaskText] = useState((initial.settings.maskSelectors ?? []).join("\n"));
  const [unmaskText, setUnmaskText] = useState((initial.settings.unmaskSelectors ?? []).join("\n"));
  const [blockText, setBlockText] = useState((initial.settings.blockSelectors ?? []).join("\n"));
  const [selectorError, setSelectorError] = useState<string | null>(null);

  const findInvalidSelector = (selectors: string[]): string | undefined => {
    if (typeof document === "undefined") return undefined;
    const fragment = document.createDocumentFragment();
    for (const selector of selectors) {
      try {
        fragment.querySelector(selector);
      } catch {
        return selector;
      }
    }
    return undefined;
  };

  const handleSave = () => {
    const maskSelectors = parseSelectorLines(maskText);
    const unmaskSelectors = parseSelectorLines(unmaskText);
    const blockSelectors = parseSelectorLines(blockText);
    const invalid = findInvalidSelector([...maskSelectors, ...unmaskSelectors, ...blockSelectors]);
    if (invalid) {
      setSelectorError(tr("无效的 CSS 选择器：{0}", invalid));
      return;
    }
    setSelectorError(null);
    saveMutation.mutate();
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      updateProjectReplaySettings(projectId, {
        enabled,
        errorSampleRate: Math.max(0, Math.min(1, sampleRatePercent / 100)),
        privacyMode,
        blockMedia,
        preErrorBufferSeconds: preBuffer,
        postErrorCaptureSeconds: postCapture,
        maxSessionDurationSeconds: maxDuration,
        maskSelectors: parseSelectorLines(maskText),
        unmaskSelectors: parseSelectorLines(unmaskText),
        blockSelectors: parseSelectorLines(blockText),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["project-replay-settings", projectId], updated);
      toast.success(tr("会话回放设置已保存，浏览器 SDK 将在下次拉取配置时生效。"));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : tr("保存失败，请检查配置范围。"));
    },
  });

  const { limits } = initial;

  return (
    <div className="grid gap-4">
      {!initial.storageReady ? (
        <Alert variant="warning">
          <AlertTitle>{tr("尚未配置可用对象存储")}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>
              {tr(
                "Session Replay 分片存储在外部对象存储的 replays/ 前缀下。未配置对象存储前，浏览器端不会启动录制。",
              )}
            </span>
            <ConsoleLink href="/settings/instance/storage" className="link link-primary">
              {tr("前往实例对象存储设置")}
            </ConsoleLink>
          </AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader className="border-b">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{tr("报错现场回放")}</CardTitle>
              <CardDescription>
                {tr(
                  "仅在页面发生错误或业务代码调用 flushReplay() 时上传脱敏回放分片，不持续录制普通会话。",
                )}
              </CardDescription>
            </div>
            <Badge variant={initial.storageReady && enabled ? "success" : "secondary"}>
              {!initial.storageReady ? tr("等待对象存储") : enabled ? tr("已启用") : tr("已关闭")}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="pt-6">
          <FieldGroup>
            <Field>
              <label className="flex cursor-pointer items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-base-content">
                    {tr("启用报错现场回放")}
                  </div>
                  <p className="text-xs text-base-content/70">
                    {tr(
                      "开启后，已接入 @openrum/browser/replay 的页面将在内存中缓冲最近操作并在出错时上报。",
                    )}
                  </p>
                </div>
                <input
                  type="checkbox"
                  className="toggle toggle-primary"
                  checked={enabled}
                  disabled={!canManage}
                  onChange={(event) => setEnabled(event.target.checked)}
                />
              </label>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="replay-error-sample-rate">
                  {tr("报错回放采样率（%）")}
                </FieldLabel>
                <Input
                  id="replay-error-sample-rate"
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  disabled={!canManage}
                  value={sampleRatePercent}
                  onChange={(event) =>
                    setSampleRatePercent(
                      Math.max(0, Math.min(100, Number(event.target.value) || 0)),
                    )
                  }
                />
                <FieldDescription>
                  {tr("按会话确定性采样，默认 100%。存储压力升高时系统会自动下调。")}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel>{tr("当前回放保留期")}</FieldLabel>
                <div className="flex h-10 items-center rounded-field border border-base-300 bg-base-200/50 px-3 text-sm text-base-content">
                  {tr("{0} 天（由实例保留策略控制）", initial.retentionDays)}
                </div>
                <FieldDescription>
                  {tr("过期回放分片由后台定时清理，并可在对象存储 replays/ 前缀配置生命周期兜底。")}
                </FieldDescription>
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="replay-pre-buffer">{tr("报错前缓冲（秒）")}</FieldLabel>
                <Input
                  id="replay-pre-buffer"
                  type="number"
                  min={limits.minPreErrorBufferSeconds}
                  max={limits.maxPreErrorBufferSeconds}
                  disabled={!canManage}
                  value={preBuffer}
                  onChange={(event) => setPreBuffer(Number(event.target.value) || 60)}
                />
                <FieldDescription>
                  {tr(
                    "范围 {0}–{1} 秒，默认 60 秒。",
                    limits.minPreErrorBufferSeconds,
                    limits.maxPreErrorBufferSeconds,
                  )}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor="replay-post-capture">{tr("报错后尾段续录（秒）")}</FieldLabel>
                <Input
                  id="replay-post-capture"
                  type="number"
                  min={limits.minPostErrorCaptureSeconds}
                  max={limits.maxPostErrorCaptureSeconds}
                  disabled={!canManage}
                  value={postCapture}
                  onChange={(event) => setPostCapture(Math.max(0, Number(event.target.value) || 0))}
                />
                <FieldDescription>
                  {tr(
                    "范围 {0}–{1} 秒，0 表示仅上报报错前缓冲。",
                    limits.minPostErrorCaptureSeconds,
                    limits.maxPostErrorCaptureSeconds,
                  )}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor="replay-max-duration">{tr("单会话录制上限（秒）")}</FieldLabel>
                <Input
                  id="replay-max-duration"
                  type="number"
                  min={limits.minMaxSessionDurationSeconds}
                  max={limits.maxMaxSessionDurationSeconds}
                  disabled={!canManage}
                  value={maxDuration}
                  onChange={(event) => setMaxDuration(Number(event.target.value) || 300)}
                />
                <FieldDescription>
                  {tr(
                    "范围 {0}–{1} 秒，默认 300 秒（5 分钟）。",
                    limits.minMaxSessionDurationSeconds,
                    limits.maxMaxSessionDurationSeconds,
                  )}
                </FieldDescription>
              </Field>
            </div>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b">
          <CardTitle>{tr("隐私脱敏策略")}</CardTitle>
          <CardDescription>
            {tr(
              "所有密码输入框始终强制遮罩，Canvas 默认不录制。可通过 DOM 属性 data-openrum-mask / unmask / block 精细控制。",
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-6">
          <FieldGroup>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-3 rounded-field border border-base-300 p-3">
                <input
                  type="radio"
                  name="privacyMode"
                  className="radio radio-sm radio-primary mt-0.5"
                  checked={privacyMode === "balanced"}
                  disabled={!canManage}
                  onChange={() => setPrivacyMode("balanced")}
                />
                <div>
                  <div className="text-sm font-medium text-base-content">
                    {tr("平衡模式（默认）")}
                  </div>
                  <p className="mt-0.5 text-xs text-base-content/70">
                    {tr("默认遮罩全部表单输入框与显式标记元素，保留页面普通静态文本以便直接阅读。")}
                  </p>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-3 rounded-field border border-base-300 p-3">
                <input
                  type="radio"
                  name="privacyMode"
                  className="radio radio-sm radio-primary mt-0.5"
                  checked={privacyMode === "strict"}
                  disabled={!canManage}
                  onChange={() => setPrivacyMode("strict")}
                />
                <div>
                  <div className="text-sm font-medium text-base-content">{tr("严格模式")}</div>
                  <p className="mt-0.5 text-xs text-base-content/70">
                    {tr(
                      "默认遮罩全部页面文本、输入框并屏蔽媒体元素，仅放行标记为 data-openrum-unmask 的区域。",
                    )}
                  </p>
                </div>
              </label>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-base-content">
              <input
                type="checkbox"
                className="checkbox checkbox-sm checkbox-primary"
                checked={blockMedia || privacyMode === "strict"}
                disabled={!canManage || privacyMode === "strict"}
                onChange={(event) => setBlockMedia(event.target.checked)}
              />
              <span>{tr("屏蔽图片、视频、音频和内嵌框架等媒体元素")}</span>
            </label>

            <div className="grid gap-4 md:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="replay-mask-selectors">{tr("额外遮罩选择器")}</FieldLabel>
                <Textarea
                  id="replay-mask-selectors"
                  rows={4}
                  disabled={!canManage}
                  className="font-mono text-xs"
                  placeholder={".user-phone\n[data-pii]"}
                  value={maskText}
                  onChange={(event) => setMaskText(event.target.value)}
                />
                <FieldDescription>
                  {tr("每行一个 CSS 选择器，匹配元素的文本将替换为 *。")}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor="replay-unmask-selectors">{tr("放行选择器")}</FieldLabel>
                <Textarea
                  id="replay-unmask-selectors"
                  rows={4}
                  disabled={!canManage}
                  className="font-mono text-xs"
                  placeholder={".public-banner\n[data-public]"}
                  value={unmaskText}
                  onChange={(event) => setUnmaskText(event.target.value)}
                />
                <FieldDescription>
                  {tr("在严格模式下放行特定区域文本（密码框不受影响）。")}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor="replay-block-selectors">{tr("整块屏蔽选择器")}</FieldLabel>
                <Textarea
                  id="replay-block-selectors"
                  rows={4}
                  disabled={!canManage}
                  className="font-mono text-xs"
                  placeholder={".payment-card\n#secret-panel"}
                  value={blockText}
                  onChange={(event) => setBlockText(event.target.value)}
                />
                <FieldDescription>
                  {tr("匹配子树在回放中显示为同尺寸空白占位块，不采集其 DOM。")}
                </FieldDescription>
              </Field>
            </div>
          </FieldGroup>

          {selectorError ? (
            <Alert variant="destructive" className="mt-4">
              <AlertDescription>{selectorError}</AlertDescription>
            </Alert>
          ) : null}

          {canManage ? (
            <div className="mt-6 flex justify-end">
              <Button variant="default" disabled={saveMutation.isPending} onClick={handleSave}>
                {saveMutation.isPending ? tr("保存中…") : tr("保存回放设置")}
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b">
          <CardTitle>{tr("Browser SDK 接入示例")}</CardTitle>
          <CardDescription>
            {tr("通过 @openrum/browser/replay 子入口按需引入，不影响主包体积。")}
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-4">
          <pre className="overflow-x-auto rounded-box border border-base-300 bg-base-200/70 p-4 font-mono text-xs text-base-content">
            {`import { init } from "@openrum/browser";
import { replayIntegration, flushReplay } from "@openrum/browser/replay";

init({
  dsn: "<YOUR_PROJECT_DSN>",
  replay: replayIntegration(),
});

// 可选：业务异常时主动上报最近操作现场
// flushReplay({ reason: "checkout_failed" });`}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}
