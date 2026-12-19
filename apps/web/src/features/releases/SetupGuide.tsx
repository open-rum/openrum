import { tr } from "@/i18n/releases";
import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { UploadTokensSection } from "@/features/settings/UploadTokensSection";
import type { SDKPlatform } from "@/lib/api/projects";
import { QuickStart } from "./QuickStart";
import { getSymbolProfile } from "./symbolProfile";

/**
 * What a Project with no release yet needs to do, in order. The token and the build snippet are
 * the real controls rather than links to them, so the first visit is the whole setup.
 */
export function SetupGuide({
  projectId,
  sdkPlatform,
}: {
  projectId: string;
  sdkPlatform?: SDKPlatform;
}) {
  const profile = getSymbolProfile(sdkPlatform);
  return (
    <section className="flex flex-col gap-6" aria-labelledby="setup-guide-title">
      <header className="flex flex-col gap-1">
        <h2 id="setup-guide-title" className="text-base font-semibold text-base-content">
          {profile.setupTitle}
        </h2>
        <p className="text-sm text-base-content/70">{profile.setupSubtitle}</p>
      </header>
      <ol className="flex flex-col gap-6">
        <li className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="badge badge-soft badge-primary badge-sm tabular-nums"
              >
                1
              </span>
              <h3 className="text-sm font-semibold text-base-content">{tr("创建上传令牌")}</h3>
            </div>
            <p className="text-sm text-base-content/70">
              {tr("令牌只用于上传，保存到 CI 的密钥设置里，环境变量名是")}{" "}
              <code className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs text-base-content">
                OPENRUM_UPLOAD_TOKEN
              </code>
              {tr("。")}
            </p>
          </div>
          <UploadTokensSection projectId={projectId} sdkPlatform={sdkPlatform} />
        </li>
        <li className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="badge badge-soft badge-primary badge-sm tabular-nums"
              >
                2
              </span>
              <h3 className="text-sm font-semibold text-base-content">{profile.step2Title}</h3>
            </div>
            <p className="text-sm text-base-content/70">{profile.step2Description}</p>
          </div>
          <QuickStart projectId={projectId} sdkPlatform={sdkPlatform} />
        </li>
        <li className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="badge badge-soft badge-primary badge-sm tabular-nums"
            >
              3
            </span>
            <h3 className="text-sm font-semibold text-base-content">{tr("构建并发布")}</h3>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>{tr("等待首次构建上传")}</CardTitle>
              <CardDescription>{profile.step3Description}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-6 text-base-content/70">
                {tr("版本号（")}
                <code className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs text-base-content">
                  release
                </code>
                {tr("）和")}{" "}
                <code className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs text-base-content">
                  dist
                </code>{" "}
                {profile.kind === "web" ? (
                  <>
                    {tr("必须与 SDK 的")}{" "}
                    <code className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs text-base-content">
                      init()
                    </code>{" "}
                    {tr("一致，否则错误堆栈无法还原。")}
                  </>
                ) : (
                  <>必须与移动端 SDK 上报的应用版本号及构建号一致，否则崩溃堆栈无法自动关联还原。</>
                )}
              </p>
            </CardContent>
          </Card>
        </li>
      </ol>
    </section>
  );
}

/**
 * The same setup, once versions exist: out of the way, but one click from the token list and the
 * snippet, and open when a link points straight at the tokens.
 */
export function AccessDetails({
  projectId,
  sdkPlatform,
}: {
  projectId: string;
  sdkPlatform?: SDKPlatform;
}) {
  const [open, setOpen] = useState(() => window.location.hash === "#upload-tokens");
  return (
    <details
      className="collapse collapse-arrow border border-base-300 bg-base-100"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="collapse-title font-medium">{tr("接入与上传令牌")}</summary>
      <div className="collapse-content">
        <div className="flex flex-col gap-4 pt-1">
          <UploadTokensSection projectId={projectId} sdkPlatform={sdkPlatform} />
          <QuickStart projectId={projectId} sdkPlatform={sdkPlatform} />
        </div>
      </div>
    </details>
  );
}
