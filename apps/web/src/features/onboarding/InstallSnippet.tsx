import { docsUrl } from "@/lib/docs";
import { rnNavigation, rnVerification, wechatMiniProgramVerification } from "./sdkSnippets";
import { tr } from "@/i18n/onboarding";
import { useMemo, useState } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { SDKPlatform } from "@/lib/api/projects";
import { SnippetCode } from "./SnippetCode";
import {
  androidGradleSnippet,
  cdnSnippet,
  integrationSnippet,
  iosSpmSnippet,
  type CDNLoadMode,
} from "./sdkSnippets";
import { toast } from "sonner";
import { writeClipboardText } from "@/lib/clipboard";

type InstallSnippetProps = {
  dsn: string | null;
  environment: string;
  platform: SDKPlatform;
};

const platformPlacement: Record<SDKPlatform, { file: string; instruction: string }> = {
  javascript: { file: tr("应用入口文件"), instruction: tr("在应用启动前初始化。") },
  react: { file: "src/main.tsx", instruction: tr("在 createRoot 之前初始化。") },
  vue: { file: "src/main.ts", instruction: tr("在 createApp 之前初始化。") },
  nextjs: { file: "app/openrum.tsx", instruction: tr("创建客户端组件，并在根布局中引入。") },
  nuxt: {
    file: "plugins/openrum.client.ts",
    instruction: tr("创建客户端插件，由 Nuxt 自动加载。"),
  },
  angular: { file: "src/main.ts", instruction: tr("在 bootstrapApplication 之前初始化。") },
  svelte: {
    file: "src/main.ts",
    instruction: tr("在应用启动前初始化；SvelteKit 使用 src/hooks.client.ts。"),
  },
  android: {
    file: "MyApplication.kt",
    instruction: tr("在 Application.onCreate() 中初始化一次。"),
  },
  ios: {
    file: "MyApp.swift",
    instruction: tr("在应用启动入口（App.init 或 AppDelegate）中初始化一次。"),
  },
  harmonyos: {
    file: "common/Rum.ets",
    instruction: tr(
      "复制 packages/harmonyos-sdk/src 到 entry/src/main/ets/openrum，声明 ohos.permission.INTERNET 并替换示例包名。",
    ),
  },
  flutter: {
    file: "lib/main.dart",
    instruction: tr("在 runApp 前初始化，并将观察器添加到 MaterialApp。"),
  },
  "react-native": {
    file: "App.tsx",
    instruction: tr("在应用入口（App.tsx 或 index.js）中初始化一次。"),
  },
  "wechat-miniprogram": {
    file: "app.js",
    instruction: tr("在 app.js 最顶部（注册 App / Page 之前）初始化一次。"),
  },
};

type InstallMethod = "navigation" | "verify" | "install" | "package" | "cdn-sync" | "cdn-async";
const managers = ["pnpm", "npm", "yarn", "bun"] as const;

export function InstallSnippet({ dsn, environment, platform }: InstallSnippetProps) {
  const [router, setRouter] = useState<"navigation" | "expo">("navigation");
  const [manager, setManager] = useState<(typeof managers)[number]>("pnpm");
  const sdkPackage =
    platform === "react-native"
      ? "@openrum/react-native"
      : platform === "wechat-miniprogram"
        ? "@openrum/wechat-miniprogram"
        : "@openrum/browser";
  const installCommand = manager + (manager === "npm" ? " install" : " add") + ` ${sdkPackage}`;
  const [copied, setCopied] = useState<InstallMethod | null>(null);
  const [cdnLoadMode, setCDNLoadMode] = useState<CDNLoadMode>("async");
  const placement = platformPlacement[platform];
  const packageSnippet = useMemo(
    () => integrationSnippet(platform, dsn, environment),
    [dsn, environment, platform],
  );
  const browserSnippet = useMemo(
    () => cdnSnippet(dsn, environment, cdnLoadMode),
    [cdnLoadMode, dsn, environment],
  );

  async function copy(method: InstallMethod, snippet: string) {
    try {
      await writeClipboardText(snippet);
      setCopied(method);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      toast.error(tr("复制失败，请手动复制"));
    }
  }

  if (platform === "flutter" || platform === "harmonyos") {
    const screen = `import { rum } from '../common/Rum';

// @Entry
onPageShow(): void {
  rum.trackScreen('/home');
}`;
    const dependency = `dependencies:
  openrum:
    git:
      url: https://github.com/open-rum/openrum.git
      path: packages/flutter-sdk`;
    return (
      <div className="flex min-w-0 flex-col gap-5">
        {platform === "flutter" && (
          <section className="space-y-2">
            <h3 className="font-medium">{tr("安装 SDK")}</h3>
            <Snippet
              value={dependency}
              label="pubspec.yaml"
              copyLabel={tr("复制配置")}
              copied={copied === "install"}
              onCopy={() => void copy("install", dependency)}
            />
            <code>flutter pub get</code>
          </section>
        )}
        <section className="space-y-2">
          <h3 className="font-medium">{tr("初始化 SDK")}</h3>
          <p>{placement.instruction}</p>
          <Snippet
            value={packageSnippet}
            label={placement.file}
            copyLabel={tr("复制配置")}
            copied={copied === "package"}
            onCopy={() => void copy("package", packageSnippet)}
          />
          {platform === "harmonyos" && (
            <Snippet
              value={screen}
              label="pages/Index.ets"
              copyLabel={tr("复制配置")}
              copied={copied === "verify"}
              onCopy={() => void copy("verify", screen)}
            />
          )}
          <a className="link" href={docsUrl("sdk/" + platform + "/")}>
            {platform === "flutter" ? "Flutter SDK" : "HarmonyOS SDK"}
          </a>
        </section>
      </div>
    );
  }

  if (platform === "wechat-miniprogram") {
    return (
      <div className="flex min-w-0 flex-col gap-5">
        <section className="space-y-2" aria-label={tr("安装 SDK")}>
          <h3 className="text-sm font-medium">{tr("1. 安装 SDK 并构建 npm")}</h3>
          <Snippet
            tools={
              <div className="flex gap-1" role="group" aria-label={tr("包管理器")}>
                {managers.map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={manager === name}
                    className="rounded-md px-2 py-1 font-mono text-xs text-base-content/65 hover:text-base-content aria-pressed:bg-base-100 aria-pressed:text-base-content aria-pressed:shadow-sm"
                    onClick={() => {
                      setManager(name);
                      setCopied(null);
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
            }
            value={installCommand}
            label={tr("终端")}
            copyLabel={tr("复制命令")}
            copied={copied === "install"}
            onCopy={() => void copy("install", installCommand)}
          />
          <p className="text-sm text-base-content/70">
            {tr("安装完成后，在微信开发者工具中执行「工具 -> 构建 npm」。")}
          </p>
        </section>
        <section className="space-y-2" aria-label={tr("初始化 SDK")}>
          <div>
            <h3 className="text-sm font-medium">{tr("2. 初始化 SDK")}</h3>
            <p className="mt-1 text-sm text-base-content/70">{placement.instruction}</p>
          </div>
          <Snippet
            value={packageSnippet}
            label={placement.file}
            copyLabel={tr("复制配置")}
            copied={copied === "package"}
            onCopy={() => void copy("package", packageSnippet)}
          />
          <p className="text-sm text-base-content/70">
            {tr(
              "SDK 会自动代理 Page 与 wx.request、监听全局错误与冷启动性能，并在切后台时通过 wx.setStorageSync 落盘队列。",
            )}
          </p>
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">{tr("3. 配置 request 合法域名")}</h3>
          <p className="text-sm text-base-content/70">
            {tr(
              "在微信公众平台「开发管理 -> 开发设置 -> 服务器域名」中，将 OpenRUM 上报域名（HTTPS）加入 request 合法域名。真机请求不带 Origin 头，无需配置 Allowed Origins。",
            )}
          </p>
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">{tr("4. 验证设备上报")}</h3>
          <p className="text-sm text-base-content/70">
            {tr("在微信开发者工具或真机中调用一次 verifyOpenRUM()，测试异常会出现在错误列表中。")}
          </p>
          <Snippet
            value={wechatMiniProgramVerification}
            label="pages/index/index.js"
            copyLabel={tr("复制配置")}
            copied={copied === "verify"}
            onCopy={() => void copy("verify", wechatMiniProgramVerification)}
          />
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">{tr("5. 上传 Source Map")}</h3>
          <p className="text-sm text-base-content/70">
            {tr(
              "未显式传入 environment 时，SDK 会按 envVersion 自动映射 develop/trial/release。发布前使用 @openrum/cli 上传主包与分包 .map 目录以还原压缩堆栈。",
            )}{" "}
            <a
              className="link"
              href={docsUrl("sdk/wechat-miniprogram/")}
              target="_blank"
              rel="noreferrer"
            >
              {tr("接入文档")}
            </a>
          </p>
        </section>
      </div>
    );
  }

  if (platform === "react-native") {
    return (
      <div className="flex min-w-0 flex-col gap-5">
        <section className="space-y-2" aria-label={tr("安装 SDK")}>
          <h3 className="text-sm font-medium">{tr("1. 安装 SDK")}</h3>
          <Snippet
            tools={
              <div className="flex gap-1" role="group" aria-label={tr("包管理器")}>
                {managers.map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={manager === name}
                    className="rounded-md px-2 py-1 font-mono text-xs text-base-content/65 hover:text-base-content aria-pressed:bg-base-100 aria-pressed:text-base-content aria-pressed:shadow-sm"
                    onClick={() => {
                      setManager(name);
                      setCopied(null);
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
            }
            value={installCommand}
            label={tr("终端")}
            copyLabel={tr("复制命令")}
            copied={copied === "install"}
            onCopy={() => void copy("install", installCommand)}
          />
        </section>
        <section className="space-y-2" aria-label={tr("初始化 SDK")}>
          <div>
            <h3 className="text-sm font-medium">{tr("2. 初始化 SDK")}</h3>
            <p className="mt-1 text-sm text-base-content/70">{placement.instruction}</p>
          </div>
          <Snippet
            value={packageSnippet}
            label={placement.file}
            copyLabel={tr("复制配置")}
            copied={copied === "package"}
            onCopy={() => void copy("package", packageSnippet)}
          />
          <p className="text-sm text-base-content/70">
            {tr(
              "默认使用内存队列。如需重启后补发离线事件，请安装并导入 AsyncStorage，在初始化时传入 storage: AsyncStorage。",
            )}
          </p>
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">{tr("3. 记录页面切换")}</h3>
          <Tabs
            value={router}
            onValueChange={(value) => {
              setRouter(value as typeof router);
              setCopied(null);
            }}
          >
            <TabsList aria-label={tr("导航方式")}>
              <TabsTrigger value="navigation">React Navigation</TabsTrigger>
              <TabsTrigger value="expo">Expo Router</TabsTrigger>
            </TabsList>
            {(["navigation", "expo"] as const).map((key) => (
              <TabsContent key={key} value={key} className="mt-2">
                <p className="mb-2 text-sm text-base-content/70">
                  {key === "expo"
                    ? tr("将路由监听加入根布局，使用文件路径模板避免上报动态参数。")
                    : tr("将页面监听合并到现有的 NavigationContainer，保留原有导航结构。")}
                </p>
                <Snippet
                  value={rnNavigation[key]}
                  label={key === "expo" ? "app/_layout.tsx" : "RootNavigator.tsx"}
                  copyLabel={tr("复制配置")}
                  copied={copied === "navigation"}
                  onCopy={() => void copy("navigation", rnNavigation[key])}
                />
              </TabsContent>
            ))}
          </Tabs>
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">{tr("4. 验证设备上报")}</h3>
          <p className="text-sm text-base-content/70">
            {tr("在开发环境中调用一次 verifyOpenRUM()，测试异常会出现在错误列表中。")}
          </p>
          <Snippet
            value={rnVerification}
            label="App.tsx"
            copyLabel={tr("复制配置")}
            copied={copied === "verify"}
            onCopy={() => void copy("verify", rnVerification)}
          />
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">{tr("5. 配置发布版本")}</h3>
          <p className="text-sm text-base-content/70">
            {tr(
              "将示例包名、release 和 dist 替换为实际构建信息。iOS 和 Android 分别上传与构建匹配的最终 Source Map。",
            )}{" "}
            <a
              className="link"
              href={docsUrl("sdk/react-native/")}
              target="_blank"
              rel="noreferrer"
            >
              {tr("接入文档")}
            </a>
          </p>
          <p className="text-sm text-base-content/70">
            {tr("纯 JS SDK 采集 JavaScript 和 React 异常，原生崩溃与 ANR 暂不采集。")}
          </p>
        </section>
      </div>
    );
  }

  if (platform === "android" || platform === "ios") {
    const isIOS = platform === "ios";
    const depSnippet = isIOS ? iosSpmSnippet() : androidGradleSnippet();
    const depHeading = isIOS ? tr("1. 添加 Swift Package 依赖") : tr("1. 添加 Gradle 依赖");
    const depAria = isIOS ? tr("添加 Swift Package 依赖") : tr("添加 Gradle 依赖");
    const depFile = isIOS ? "Package.swift" : "app/build.gradle.kts";
    return (
      <div className="flex min-w-0 flex-col gap-5">
        <section className="space-y-2" aria-label={depAria}>
          <h3 className="text-sm font-medium">{depHeading}</h3>
          <Snippet
            value={depSnippet}
            label={depFile}
            copyLabel={tr("复制配置")}
            copied={copied === "install"}
            onCopy={() => void copy("install", depSnippet)}
          />
        </section>
        <section className="space-y-2" aria-label={tr("初始化 SDK")}>
          <div>
            <h3 className="text-sm font-medium">{tr("2. 初始化 SDK")}</h3>
            <p className="mt-1 text-sm text-base-content/70">{placement.instruction}</p>
          </div>
          <Snippet
            value={packageSnippet}
            label={placement.file}
            copyLabel={tr("复制配置")}
            copied={copied === "package"}
            onCopy={() => void copy("package", packageSnippet)}
          />
        </section>
      </div>
    );
  }

  return (
    <Tabs defaultValue="package" className="min-w-0 gap-4">
      <TabsList aria-label={tr("SDK 安装方式")}>
        <TabsTrigger value="package">{tr("包管理器")}</TabsTrigger>
        <TabsTrigger value="cdn">{tr("CDN 脚本")}</TabsTrigger>
      </TabsList>
      <TabsContent value="package" className="flex min-w-0 flex-col gap-5">
        <section className="space-y-2" aria-label={tr("安装 SDK")}>
          <h3 className="text-sm font-medium">{tr("1. 安装 SDK")}</h3>
          <Snippet
            tools={
              <div className="flex gap-1" role="group" aria-label={tr("包管理器")}>
                {managers.map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={manager === name}
                    className="rounded-md px-2 py-1 font-mono text-xs text-base-content/65 hover:text-base-content aria-pressed:bg-base-100 aria-pressed:text-base-content aria-pressed:shadow-sm"
                    onClick={() => {
                      setManager(name);
                      setCopied(null);
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
            }
            value={installCommand}
            label={tr("终端")}
            copyLabel={tr("复制命令")}
            copied={copied === "install"}
            onCopy={() => void copy("install", installCommand)}
          />
        </section>
        <section className="space-y-2" aria-label={tr("初始化 SDK")}>
          <div>
            <h3 className="text-sm font-medium">{tr("2. 初始化 SDK")}</h3>
            <p className="mt-1 text-sm text-base-content/70">{placement.instruction}</p>
          </div>
          <Snippet
            value={packageSnippet}
            label={placement.file}
            copyLabel={tr("复制配置")}
            copied={copied === "package"}
            onCopy={() => void copy("package", packageSnippet)}
          />
        </section>
      </TabsContent>
      <TabsContent value="cdn" className="flex flex-col gap-4">
        <p className="text-sm text-base-content/70">
          {tr("将以下代码添加到 HTML 中，无需安装依赖。")}
        </p>
        <Tabs
          value={cdnLoadMode}
          onValueChange={(value) => setCDNLoadMode(value as CDNLoadMode)}
          className="gap-4"
        >
          <TabsList aria-label={tr("CDN 加载方式")}>
            <TabsTrigger value="async">{tr("异步加载（推荐）")}</TabsTrigger>
            <TabsTrigger value="sync">{tr("同步加载")}</TabsTrigger>
          </TabsList>
          <TabsContent value="async" className="flex flex-col gap-3">
            <p className="text-sm text-base-content/70">
              {tr("不阻塞页面加载；SDK 加载完成前的事件可能无法采集。")}
            </p>
            <Snippet
              value={browserSnippet}
              label="HTML"
              copyLabel={tr("复制配置")}
              copied={copied === "cdn-async"}
              onCopy={() => void copy("cdn-async", browserSnippet)}
            />
          </TabsContent>
          <TabsContent value="sync" className="flex flex-col gap-3">
            <p className="text-sm text-base-content/70">
              {tr("先加载 SDK，再执行后续脚本；页面会等待脚本下载完成。")}
            </p>
            <Snippet
              value={browserSnippet}
              label="HTML"
              copyLabel={tr("复制配置")}
              copied={copied === "cdn-sync"}
              onCopy={() => void copy("cdn-sync", browserSnippet)}
            />
          </TabsContent>
        </Tabs>
      </TabsContent>
    </Tabs>
  );
}

function Snippet({
  tools,
  value,
  label,
  copyLabel,
  copied,
  onCopy,
}: {
  tools?: React.ReactNode;
  value: string;
  label: string;
  copyLabel: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-box border border-base-300 bg-base-200">
      <div className="flex items-center justify-between gap-1 border-b border-base-300 px-2 py-1">
        {tools ?? (
          <span className="min-w-0 break-all px-2 font-mono text-xs font-medium text-base-content/75">
            {label}
          </span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onCopy}
          aria-label={copied ? tr("已复制") : copyLabel}
          title={copied ? tr("已复制") : copyLabel}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </Button>
        <span className="sr-only" role="status">
          {copied ? tr("{0}成功", copyLabel) : ""}
        </span>
      </div>
      <pre
        className="overflow-x-auto px-4 py-3 text-[13px] leading-[1.65]"
        tabIndex={0}
        aria-label={label}
      >
        <SnippetCode value={value} command={Boolean(tools)} />
      </pre>
    </div>
  );
}
