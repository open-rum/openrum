import { tr } from "@/i18n/releases";
import { locale } from "@/i18n";
import { useState } from "react";
import { CheckCircle2Icon, CheckIcon, CopyIcon, KeyRoundIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeMockup } from "@/components/ui/code-mockup";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { SDKPlatform } from "@/lib/api/projects";
import { writeClipboardText } from "@/lib/clipboard";
import { docsUrl } from "@/lib/docs";
import {
  cliQuickStartSnippet,
  dsymQuickStartSnippet,
  proguardQuickStartSnippet,
  quickStartSnippet,
  reactNativeSourceMapQuickStartSnippet,
  wechatMiniProgramSourceMapQuickStartSnippet,
} from "./releaseLinks";
import { getSymbolProfile } from "./symbolProfile";

export function QuickStart({
  projectId,
  sdkPlatform,
}: {
  projectId: string;
  sdkPlatform?: SDKPlatform;
}) {
  const profile = getSymbolProfile(sdkPlatform);
  const [mode, setMode] = useState<"vite" | "cli">("vite");
  const [rnPlatform, setRnPlatform] = useState<"android" | "ios">("android");
  const [copied, setCopied] = useState(false);

  const viteCode = quickStartSnippet(window.location.origin, projectId);
  const cliCode = cliQuickStartSnippet(window.location.origin, projectId);
  const mobileCode =
    profile.kind === "android"
      ? proguardQuickStartSnippet(window.location.origin, projectId)
      : profile.kind === "react-native"
        ? reactNativeSourceMapQuickStartSnippet(window.location.origin, projectId, rnPlatform)
        : profile.kind === "wechat-miniprogram"
          ? wechatMiniProgramSourceMapQuickStartSnippet(window.location.origin, projectId)
          : dsymQuickStartSnippet(window.location.origin, projectId);
  const activeCode = profile.kind === "web" ? (mode === "vite" ? viteCode : cliCode) : mobileCode;

  async function copySnippet() {
    try {
      await writeClipboardText(activeCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in insecure contexts; leave the code selectable.
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{tr("CI 自动上传")}</CardTitle>
        <CardDescription>{profile.quickStartDescription}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {profile.kind === "web" ? (
          <Tabs
            value={mode}
            onValueChange={(value) => {
              setMode(value === "cli" ? "cli" : "vite");
              setCopied(false);
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TabsList>
                <TabsTrigger value="vite">{tr("Vite（React / Vue / Astro）")}</TabsTrigger>
                <TabsTrigger value="cli">{tr("CLI（Next.js / Webpack / 其他）")}</TabsTrigger>
              </TabsList>
              <Button type="button" variant="outline" size="sm" onClick={() => void copySnippet()}>
                {copied ? <CheckIcon /> : <CopyIcon />}
                {copied ? tr("已复制") : tr("复制代码")}
              </Button>
            </div>
            <TabsContent value="vite" className="mt-3">
              <CodeMockup code={viteCode} mode="lines" />
            </TabsContent>
            <TabsContent value="cli" className="mt-3">
              <CodeMockup code={cliCode} mode="shell" />
            </TabsContent>
          </Tabs>
        ) : (
          <div className="grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-base-content/70">
                {profile.kind === "android"
                  ? "Gradle / CI 命令（@openrum/cli）"
                  : profile.kind === "react-native"
                    ? "React Native / Expo CI 命令（@openrum/cli）"
                    : profile.kind === "wechat-miniprogram"
                      ? "微信小程序 / miniprogram-ci 命令（@openrum/cli）"
                      : "Xcode Archive / CI 命令（@openrum/cli）"}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={() => void copySnippet()}>
                {copied ? <CheckIcon /> : <CopyIcon />}
                {copied ? tr("已复制") : tr("复制代码")}
              </Button>
            </div>
            {profile.kind === "react-native" && (
              <div className="join" role="group" aria-label="React Native">
                {(["android", "ios"] as const).map((os) => (
                  <button
                    key={os}
                    type="button"
                    className={`btn btn-sm join-item ${os === rnPlatform ? "btn-active" : ""}`}
                    aria-pressed={os === rnPlatform}
                    onClick={() => {
                      setRnPlatform(os);
                      setCopied(false);
                    }}
                  >
                    {os === "ios" ? "iOS" : "Android"}
                  </button>
                ))}
              </div>
            )}
            <CodeMockup code={mobileCode} mode="shell" />
          </div>
        )}
        <div className="flex flex-col gap-2 pt-1 text-xs leading-5 text-base-content/70">
          <p className="flex items-start gap-2">
            <KeyRoundIcon
              className="mt-0.5 size-4 shrink-0 text-base-content/70"
              aria-hidden="true"
            />
            <span>
              {tr("在 CI 中把上传令牌设为")}{" "}
              <code className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs text-base-content">
                OPENRUM_UPLOAD_TOKEN
              </code>
              {tr("；仅在设置该环境变量时启用上传，不影响本地开发与构建。")}
            </span>
          </p>
          <p className="flex items-start gap-2">
            <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            <span>
              {profile.kind === "android" ? (
                <>
                  <code>--release</code> 与 <code>--dist</code> 必须分别对应应用的{" "}
                  <code>versionName</code> 与 <code>versionCode</code>。{" "}
                </>
              ) : profile.kind === "ios" ? (
                <>
                  <code>--release</code> 与 <code>--dist</code> 必须分别对应应用的{" "}
                  <code>CFBundleShortVersionString</code> 与 <code>CFBundleVersion</code>。{" "}
                </>
              ) : profile.kind === "react-native" ? (
                <>
                  <code>--release</code> 与 <code>--dist</code> 必须与{" "}
                  <code>@openrum/react-native</code> 中 <code>init()</code> 的配置一致（建议用{" "}
                  <code>ios-*</code> / <code>android-*</code> 区分双端包）。{" "}
                </>
              ) : profile.kind === "wechat-miniprogram" ? (
                <>
                  <code>--release</code> 必须与 <code>@openrum/wechat-miniprogram</code> 中{" "}
                  <code>init()</code> 的 <code>release</code>（或小程序线上版本号）一致；CLI
                  会递归上传主包与分包 <code>.map</code> 文件。{" "}
                </>
              ) : (
                <>
                  {tr("release 与 dist 必须与 SDK 的")}{" "}
                  <code className="rounded-selector bg-base-200 px-1.5 py-0.5 font-mono text-xs text-base-content">
                    init()
                  </code>{" "}
                  {tr("一致。")}{" "}
                </>
              )}
              <a
                className="link"
                href={docsUrl(profile.docsPath, locale)}
                target="_blank"
                rel="noreferrer"
              >
                {tr("查看文档")}
              </a>
            </span>
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
