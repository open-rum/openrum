import { tr } from "@/i18n/releases";
import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { UploadTokensSection } from "@/features/settings/UploadTokensSection";
import { QuickStart } from "./QuickStart";

/**
 * What a Project with no release yet needs to do, in order. The token and the build snippet are
 * the real controls rather than links to them, so the first visit is the whole setup.
 */
export function SetupGuide({ projectId }: { projectId: string }) {
  return (
    <section className="flex flex-col gap-6" aria-labelledby="setup-guide-title">
      <header className="flex flex-col gap-1">
        <h2 id="setup-guide-title" className="text-base font-semibold text-base-content">
          {tr("第一次使用：三步让 Source Map 生效")}
        </h2>
        <p className="text-sm text-base-content/70">
          {tr("构建时由插件自动登记版本并上传文件；这里不需要手动操作。")}
        </p>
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
          <UploadTokensSection projectId={projectId} />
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
              <h3 className="text-sm font-semibold text-base-content">{tr("配置构建插件")}</h3>
            </div>
            <p className="text-sm text-base-content/70">
              {tr("把插件加进构建配置，并使用隐藏的 Source Map。")}
            </p>
          </div>
          <QuickStart projectId={projectId} />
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
              <CardDescription>
                {tr("构建结束后，对应的版本和 Source Map 文件将自动显示在本页。")}
              </CardDescription>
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
                {tr("必须与 SDK 的")}{" "}
                <code className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs text-base-content">
                  init()
                </code>{" "}
                {tr("一致，否则错误堆栈无法还原。")}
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
export function AccessDetails({ projectId }: { projectId: string }) {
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
          <UploadTokensSection projectId={projectId} />
          <QuickStart projectId={projectId} />
        </div>
      </div>
    </details>
  );
}
