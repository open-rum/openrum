import { versions } from "../../lib/versions.mjs";

export type PlatformId = "web" | "ios" | "android" | "rn" | "wechat";

export type PlatformBarsBottom = {
  kind: "bars";
  label: string;
  value: string;
  unit: string;
  bars: readonly number[];
  highlightFrom: number;
};

export type PlatformScenesBottom = {
  kind: "scenes";
  label: string;
  tag: string;
  rows: readonly { name: string; pct: number; highlight?: boolean }[];
};

export type PlatformSpec = {
  id: PlatformId;
  tabLabel: string;
  title: string;
  req: string;
  pkg: string;
  docPath: string;
  docLabel: string;
  footNote: string;
  topChart: {
    label: string;
    value?: string;
    unit?: string;
    delta?: string;
    legends?: readonly { label: string; tone: "a" | "b" }[];
    prevPath?: string;
    areaPath: string;
    mainPath: string;
    secondPath?: string;
    dotX: number;
    dotY: number;
  };
  bottomLeft: PlatformBarsBottom | PlatformScenesBottom;
  bottomRight: readonly { label: string; value: string; ok?: boolean }[];
  code: {
    file: string;
    lang: string;
    installKind: "cmd" | "pkg";
    installMain: string;
    installDim?: string;
    installBadge: string;
    highlightLine: number;
    copyText: string;
    lines: readonly string[];
  };
};

// Simple Icons SVG path data (MIT/CC0) bundled inline to keep zero external requests.
export const platformIconPaths: Record<PlatformId, string> = {
  web: "",
  ios: "M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701",
  android:
    "M18.4395 5.5586c-.675 1.1664-1.352 2.3318-2.0274 3.498-.0366-.0155-.0742-.0286-.1113-.043-1.8249-.6957-3.484-.8-4.42-.787-1.8551.0185-3.3544.4643-4.2597.8203-.084-.1494-1.7526-3.021-2.0215-3.4864a1.1451 1.1451 0 0 0-.1406-.1914c-.3312-.364-.9054-.4859-1.379-.203-.475.282-.7136.9361-.3886 1.5019 1.9466 3.3696-.0966-.2158 1.9473 3.3593.0172.031-.4946.2642-1.3926 1.0177C2.8987 12.176.452 14.772 0 18.9902h24c-.119-1.1108-.3686-2.099-.7461-3.0683-.7438-1.9118-1.8435-3.2928-2.7402-4.1836a12.1048 12.1048 0 0 0-2.1309-1.6875c.6594-1.122 1.312-2.2559 1.9649-3.3848.2077-.3615.1886-.7956-.0079-1.1191a1.1001 1.1001 0 0 0-.8515-.5332c-.5225-.0536-.9392.3128-1.0488.5449zm-.0391 8.461c.3944.5926.324 1.3306-.1563 1.6503-.4799.3197-1.188.0985-1.582-.4941-.3944-.5927-.324-1.3307.1563-1.6504.4727-.315 1.1812-.1086 1.582.4941zM7.207 13.5273c.4803.3197.5506 1.0577.1563 1.6504-.394.5926-1.1038.8138-1.584.4941-.48-.3197-.5503-1.0577-.1563-1.6504.4008-.6021 1.1087-.8106 1.584-.4941z",
  rn: "M14.23 12.004a2.236 2.236 0 0 1-2.235 2.236 2.236 2.236 0 0 1-2.236-2.236 2.236 2.236 0 0 1 2.235-2.236 2.236 2.236 0 0 1 2.236 2.236zm2.648-10.69c-1.346 0-3.107.96-4.888 2.622-1.78-1.653-3.542-2.602-4.887-2.602-.41 0-.783.093-1.106.278-1.375.793-1.683 3.264-.973 6.365C1.98 8.917 0 10.42 0 12.004c0 1.59 1.99 3.097 5.043 4.03-.704 3.113-.39 5.588.988 6.38.32.187.69.275 1.102.275 1.345 0 3.107-.96 4.888-2.624 1.78 1.654 3.542 2.603 4.887 2.603.41 0 .783-.09 1.106-.275 1.374-.792 1.683-3.263.973-6.365C22.02 15.096 24 13.59 24 12.004c0-1.59-1.99-3.097-5.043-4.032.704-3.11.39-5.587-.988-6.38-.318-.184-.688-.277-1.092-.278zm-.005 1.09v.006c.225 0 .406.044.558.127.666.382.955 1.835.73 3.704-.054.46-.142.945-.25 1.44-.96-.236-2.006-.417-3.107-.534-.66-.905-1.345-1.727-2.035-2.447 1.592-1.48 3.087-2.292 4.105-2.295zm-9.77.02c1.012 0 2.514.808 4.11 2.28-.686.72-1.37 1.537-2.02 2.442-1.107.117-2.154.298-3.113.538-.112-.49-.195-.964-.254-1.42-.23-1.868.054-3.32.714-3.707.19-.09.4-.127.563-.132zm4.882 3.05c.455.468.91.992 1.36 1.564-.44-.02-.89-.034-1.345-.034-.46 0-.915.01-1.36.034.44-.572.895-1.096 1.345-1.565zM12 8.1c.74 0 1.477.034 2.202.093.406.582.802 1.203 1.183 1.86.372.64.71 1.29 1.018 1.946-.308.655-.646 1.31-1.013 1.95-.38.66-.773 1.288-1.18 1.87-.728.063-1.466.098-2.21.098-.74 0-1.477-.035-2.202-.093-.406-.582-.802-1.204-1.183-1.86-.372-.64-.71-1.29-1.018-1.946.303-.657.646-1.313 1.013-1.954.38-.66.773-1.286 1.18-1.868.728-.064 1.466-.098 2.21-.098zm-3.635.254c-.24.377-.48.763-.704 1.16-.225.39-.435.782-.635 1.174-.265-.656-.49-1.31-.676-1.947.64-.15 1.315-.283 2.015-.386zm7.26 0c.695.103 1.365.23 2.006.387-.18.632-.405 1.282-.66 1.933-.2-.39-.41-.783-.64-1.174-.225-.392-.465-.774-.705-1.146zm3.063.675c.484.15.944.317 1.375.498 1.732.74 2.852 1.708 2.852 2.476-.005.768-1.125 1.74-2.857 2.475-.42.18-.88.342-1.355.493-.28-.958-.646-1.956-1.1-2.98.45-1.017.81-2.01 1.085-2.964zm-13.395.004c.278.96.645 1.957 1.1 2.98-.45 1.017-.812 2.01-1.086 2.964-.484-.15-.944-.318-1.37-.5-1.732-.737-2.852-1.706-2.852-2.474 0-.768 1.12-1.742 2.852-2.476.42-.18.88-.342 1.356-.494zm11.678 4.28c.265.657.49 1.312.676 1.948-.64.157-1.316.29-2.016.39.24-.375.48-.762.705-1.158.225-.39.435-.788.636-1.18zm-9.945.02c.2.392.41.783.64 1.175.23.39.465.772.705 1.143-.695-.102-1.365-.23-2.006-.386.18-.63.406-1.282.66-1.933zM17.92 16.32c.112.493.2.968.254 1.423.23 1.868-.054 3.32-.714 3.708-.147.09-.338.128-.563.128-1.012 0-2.514-.807-4.11-2.28.686-.72 1.37-1.536 2.02-2.44 1.107-.118 2.154-.3 3.113-.54zm-11.83.01c.96.234 2.006.415 3.107.532.66.905 1.345 1.727 2.035 2.446-1.595 1.483-3.092 2.295-4.11 2.295-.22-.005-.406-.05-.553-.132-.666-.38-.955-1.834-.73-3.703.054-.46.142-.944.25-1.438zm4.56.64c.44.02.89.034 1.345.034.46 0 .915-.01 1.36-.034-.44.572-.895 1.095-1.345 1.565-.455-.47-.91-.993-1.36-1.565z",
  wechat:
    "M8.691 2.188C3.891 2.188 0 5.476 0 9.53c0 2.212 1.17 4.203 3.002 5.55a.59.59 0 0 1 .213.665l-.39 1.48c-.019.07-.048.141-.048.213 0 .163.13.295.29.295a.326.326 0 0 0 .167-.054l1.903-1.114a.864.864 0 0 1 .717-.098 10.16 10.16 0 0 0 2.837.403c.276 0 .543-.027.811-.05-.857-2.578.157-4.972 1.932-6.446 1.703-1.415 3.882-1.98 5.853-1.838-.576-3.583-4.196-6.348-8.596-6.348zM5.785 5.991c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178A1.17 1.17 0 0 1 4.623 7.17c0-.651.52-1.18 1.162-1.18zm5.813 0c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178 1.17 1.17 0 0 1-1.162-1.178c0-.651.52-1.18 1.162-1.18zm5.34 2.867c-1.797-.052-3.746.512-5.28 1.786-1.72 1.428-2.687 3.72-1.78 6.22.942 2.453 3.666 4.229 6.884 4.229.826 0 1.622-.12 2.361-.336a.722.722 0 0 1 .598.082l1.584.926a.272.272 0 0 0 .14.047c.134 0 .24-.111.24-.247 0-.06-.023-.12-.038-.177l-.327-1.233a.582.582 0 0 1-.023-.156.49.49 0 0 1 .201-.398C23.024 18.48 24 16.82 24 14.98c0-3.21-2.931-5.837-6.656-6.088V8.89c-.135-.01-.27-.027-.407-.03zm-2.53 3.274c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.97-.982zm4.844 0c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.969-.982z",
};

export function platformSectionCopy(zh: boolean) {
  return zh
    ? {
        title: "全端覆盖，统一观测",
        lead: "一套自托管实例，同时监控 Web、App 与小程序",
        tabsLabel: "支持的平台",
        copyLabel: "复制",
        copiedLabel: "已复制",
      }
    : {
        title: "Every platform, one view.",
        lead: "One self-hosted instance for Web, native mobile, and Mini Programs.",
        tabsLabel: "Supported platforms",
        copyLabel: "Copy",
        copiedLabel: "Copied",
      };
}

export function getPlatforms(zh: boolean): PlatformSpec[] {
  return [
    {
      id: "web",
      tabLabel: "Web",
      title: zh ? "Web 浏览器" : "Web",
      req: `v${versions.browser}`,
      pkg: "@openrum/browser",
      docPath: "/sdk/browser/",
      docLabel: zh ? "查看 Browser SDK 文档" : "Browser SDK docs",
      footNote: zh
        ? "示例数据 · React / Vue / Next.js / Astro"
        : "Sample data · React / Vue / Next.js / Astro",
      topChart: {
        label: "LCP P75",
        value: "1.28",
        unit: "s",
        delta: "-14%",
        prevPath: "M 4 24 C 46 22, 82 28, 128 21 C 174 14, 214 24, 260 20 C 306 16, 356 22, 432 19",
        areaPath:
          "M 4 42 C 42 40, 78 48, 124 34 C 170 20, 210 38, 256 29 C 302 20, 348 34, 432 28 L 432 72 L 4 72 Z",
        mainPath: "M 4 42 C 42 40, 78 48, 124 34 C 170 20, 210 38, 256 29 C 302 20, 348 34, 432 28",
        dotX: 432,
        dotY: 28,
      },
      bottomLeft: {
        kind: "bars",
        label: "INP P75",
        value: "62",
        unit: "ms",
        bars: [42, 48, 56, 44, 62, 52, 40, 50, 38, 34, 30, 32],
        highlightFrom: 9,
      },
      bottomRight: [
        { label: zh ? "CLS 布局偏移" : "CLS shift", value: "0.02", ok: true },
        { label: zh ? "错误回放" : "Session replay", value: "Replay" },
      ],
      code: {
        file: "monitoring.ts",
        lang: "TypeScript",
        installKind: "cmd",
        installMain: "pnpm add @openrum/browser",
        installBadge: "npm · CDN",
        highlightLine: 3,
        copyText: `import { init } from "@openrum/browser";\n\ninit({\n  dsn: "https://KEY@rum.example.com/ingest/v1/envelope",\n  environment: "production",\n  release: "storefront@1.8.0",\n});`,
        lines: [
          `<span class="ck">import</span> { <span class="cf">init</span> } <span class="ck">from</span> <span class="cs">"@openrum/browser"</span>;`,
          ``,
          `<span class="cf">init</span>({`,
          `  <span class="cp">dsn</span>: <span class="cs">"https://KEY@rum.example.com/ingest/v1/envelope"</span>,`,
          `  <span class="cp">environment</span>: <span class="cs">"production"</span>,`,
          `  <span class="cp">release</span>: <span class="cs">"storefront@1.8.0"</span>,`,
          `});`,
        ],
      },
    },
    {
      id: "ios",
      tabLabel: "iOS",
      title: "iOS",
      req: "iOS 15+",
      pkg: "open-rum/openrum-ios",
      docPath: "/sdk/ios/",
      docLabel: zh ? "查看 iOS SDK 文档" : "iOS SDK docs",
      footNote: zh
        ? "示例数据 · SwiftUI / MetricKit / dSYM"
        : "Sample data · SwiftUI / MetricKit / dSYM",
      topChart: {
        label: zh ? "冷启动耗时 P75" : "Cold start P75",
        value: "412",
        unit: "ms",
        delta: "-11%",
        prevPath:
          "M 4 26 C 44 24, 76 18, 120 22 C 164 26, 200 16, 246 20 C 292 24, 336 16, 382 20 C 408 22, 422 20, 432 22",
        areaPath:
          "M 4 46 C 42 42, 74 52, 116 37 C 158 22, 196 39, 240 27 C 284 15, 324 36, 368 30 C 400 26, 418 36, 432 32 L 432 72 L 4 72 Z",
        mainPath:
          "M 4 46 C 42 42, 74 52, 116 37 C 158 22, 196 39, 240 27 C 284 15, 324 36, 368 30 C 400 26, 418 36, 432 32",
        dotX: 432,
        dotY: 32,
      },
      bottomLeft: {
        kind: "bars",
        label: zh ? "流畅帧率" : "Frame rate",
        value: "59.4",
        unit: "fps",
        bars: [68, 74, 70, 82, 78, 86, 74, 88, 84, 92, 96, 94],
        highlightFrom: 9,
      },
      bottomRight: [
        { label: zh ? "无崩溃会话" : "Crash-free", value: "99.94%", ok: true },
        { label: "App Hang", value: "0.08%" },
      ],
      code: {
        file: "MyApp.swift",
        lang: "Swift",
        installKind: "pkg",
        installMain: "github.com/open-rum/openrum-ios",
        installDim: 'from: "0.1.0"',
        installBadge: "Swift Package",
        highlightLine: 3,
        copyText: `import OpenRUM\n\nOpenRUM.start { options in\n  options.dsn = "https://KEY@rum.example.com/ingest/v1/envelope"\n  options.environment = "production"\n  options.tracePropagationTargets = ["api.example.com"]\n}`,
        lines: [
          `<span class="ck">import</span> <span class="cf">OpenRUM</span>`,
          ``,
          `<span class="cf">OpenRUM</span>.start { options <span class="ck">in</span>`,
          `  <span class="cp">options.dsn</span> = <span class="cs">"https://KEY@rum.example.com/ingest/v1/envelope"</span>`,
          `  <span class="cp">options.environment</span> = <span class="cs">"production"</span>`,
          `  <span class="cp">options.tracePropagationTargets</span> = [<span class="cs">"api.example.com"</span>]`,
          `}`,
        ],
      },
    },
    {
      id: "android",
      tabLabel: "Android",
      title: "Android",
      req: "API 21+",
      pkg: "dev.openrum:openrum-android",
      docPath: "/sdk/android/",
      docLabel: zh ? "查看 Android SDK 文档" : "Android SDK docs",
      footNote: zh ? "示例数据 · OkHttp / ANR / ProGuard" : "Sample data · OkHttp / ANR / ProGuard",
      topChart: {
        label: zh ? "冷启动耗时 P75" : "Cold start P75",
        value: "486",
        unit: "ms",
        delta: "-9%",
        prevPath: "M 4 22 C 50 25, 92 18, 140 24 C 188 30, 232 19, 280 23 C 328 27, 376 19, 432 21",
        areaPath:
          "M 4 48 C 44 42, 86 50, 130 34 C 174 18, 218 36, 266 28 C 314 20, 362 38, 432 30 L 432 72 L 4 72 Z",
        mainPath: "M 4 48 C 44 42, 86 50, 130 34 C 174 18, 218 36, 266 28 C 314 20, 362 38, 432 30",
        dotX: 432,
        dotY: 30,
      },
      bottomLeft: {
        kind: "bars",
        label: zh ? "慢帧率" : "Slow frames",
        value: "1.8",
        unit: "%",
        bars: [64, 58, 72, 52, 60, 48, 54, 44, 42, 34, 30, 28],
        highlightFrom: 9,
      },
      bottomRight: [
        { label: zh ? "ANR 无忧" : "ANR-free", value: "99.97%", ok: true },
        { label: zh ? "符号还原" : "Symbolication", value: "ProGuard" },
      ],
      code: {
        file: "MyApplication.kt",
        lang: "Kotlin",
        installKind: "pkg",
        installMain: 'implementation("dev.openrum:openrum-android:0.1.0")',
        installBadge: "Maven Central",
        highlightLine: 3,
        copyText: `import dev.openrum.android.OpenRUM\n\nOpenRUM.init(this) {\n  dsn = "https://KEY@rum.example.com/ingest/v1/envelope"\n  environment = "production"\n  release = BuildConfig.VERSION_NAME\n}`,
        lines: [
          `<span class="ck">import</span> <span class="cf">dev.openrum.android.OpenRUM</span>`,
          ``,
          `<span class="cf">OpenRUM</span>.init(<span class="ck">this</span>) {`,
          `  <span class="cp">dsn</span> = <span class="cs">"https://KEY@rum.example.com/ingest/v1/envelope"</span>`,
          `  <span class="cp">environment</span> = <span class="cs">"production"</span>`,
          `  <span class="cp">release</span> = BuildConfig.VERSION_NAME`,
          `}`,
        ],
      },
    },
    {
      id: "rn",
      tabLabel: "React Native",
      title: "React Native",
      req: `v${versions.reactNative} · iOS & Android`,
      pkg: "@openrum/react-native",
      docPath: "/sdk/react-native/",
      docLabel: zh ? "查看 React Native 文档" : "React Native docs",
      footNote: zh ? "示例数据 · Expo Go / Hermes Map" : "Sample data · Expo Go / Hermes Map",
      topChart: {
        label: zh ? "双端冷启动对比 P75" : "iOS vs Android start P75",
        legends: [
          { label: "iOS 510ms", tone: "a" },
          { label: "Android 584ms", tone: "b" },
        ],
        secondPath:
          "M 4 28 C 46 24, 88 32, 134 22 C 180 12, 224 26, 272 20 C 320 14, 368 25, 432 22",
        areaPath:
          "M 4 46 C 46 42, 88 50, 134 38 C 180 26, 224 42, 272 34 C 320 26, 368 40, 432 36 L 432 72 L 4 72 Z",
        mainPath: "M 4 46 C 46 42, 88 50, 134 38 C 180 26, 224 42, 272 34 C 320 26, 368 40, 432 36",
        dotX: 432,
        dotY: 36,
      },
      bottomLeft: {
        kind: "bars",
        label: zh ? "JS 帧率" : "JS FPS",
        value: "58.9",
        unit: "fps",
        bars: [72, 78, 74, 84, 80, 82, 76, 86, 88, 90, 92, 91],
        highlightFrom: 9,
      },
      bottomRight: [
        { label: zh ? "双端无崩溃" : "Crash-free", value: "99.91%", ok: true },
        { label: zh ? "堆栈还原" : "Stack traces", value: "Hermes Map" },
      ],
      code: {
        file: "app/_layout.tsx",
        lang: "TSX",
        installKind: "cmd",
        installMain: "pnpm add @openrum/react-native",
        installBadge: "npm",
        highlightLine: 3,
        copyText: `import { init } from "@openrum/react-native";\n\ninit({\n  dsn: "https://KEY@rum.example.com/ingest/v1/envelope",\n  environment: "production",\n  release: "2.4.0",\n});`,
        lines: [
          `<span class="ck">import</span> { <span class="cf">init</span> } <span class="ck">from</span> <span class="cs">"@openrum/react-native"</span>;`,
          ``,
          `<span class="cf">init</span>({`,
          `  <span class="cp">dsn</span>: <span class="cs">"https://KEY@rum.example.com/ingest/v1/envelope"</span>,`,
          `  <span class="cp">environment</span>: <span class="cs">"production"</span>,`,
          `  <span class="cp">release</span>: <span class="cs">"2.4.0"</span>,`,
          `});`,
        ],
      },
    },
    {
      id: "wechat",
      tabLabel: zh ? "微信小程序" : "WeChat Mini Program",
      title: zh ? "微信小程序" : "WeChat Mini Program",
      req: "< 20 KB",
      pkg: "@openrum/wechat-miniprogram",
      docPath: "/sdk/wechat-miniprogram/",
      docLabel: zh ? "查看微信小程序文档" : "WeChat SDK docs",
      footNote: zh
        ? "示例数据 · Taro / uni-app / 主分包还原"
        : "Sample data · Taro / uni-app / Subpackages",
      topChart: {
        label: zh ? "小程序冷启动 P75" : "Mini Program start P75",
        value: "640",
        unit: "ms",
        delta: "-16%",
        prevPath: "M 4 24 C 48 20, 90 28, 136 22 C 182 16, 228 24, 276 20 C 324 16, 372 22, 432 20",
        areaPath:
          "M 4 48 C 46 44, 88 52, 134 36 C 180 20, 226 38, 274 30 C 322 22, 370 36, 432 29 L 432 72 L 4 72 Z",
        mainPath: "M 4 48 C 46 44, 88 52, 134 36 C 180 20, 226 38, 274 30 C 322 22, 370 36, 432 29",
        dotX: 432,
        dotY: 29,
      },
      bottomLeft: {
        kind: "scenes",
        label: zh ? "访问场景 Top 入口" : "Top entry scenes",
        tag: "wx.scene",
        rows: zh
          ? [
              { name: "扫码 1011", pct: 46, highlight: true },
              { name: "会话 1007", pct: 31 },
              { name: "发现 1001", pct: 23 },
            ]
          : [
              { name: "QR 1011", pct: 46, highlight: true },
              { name: "Chat 1007", pct: 31 },
              { name: "Main 1001", pct: 23 },
            ],
      },
      bottomRight: [
        { label: zh ? "wx.request 成功" : "wx.request ok", value: "99.82%", ok: true },
        { label: zh ? "主分包还原" : "Subpackages", value: "Source Map" },
      ],
      code: {
        file: "app.ts",
        lang: "TypeScript",
        installKind: "cmd",
        installMain: "npm i @openrum/wechat-miniprogram",
        installBadge: zh ? "npm 构建" : "npm",
        highlightLine: 3,
        copyText: `import { init } from "@openrum/wechat-miniprogram";\n\ninit({\n  dsn: "https://KEY@rum.example.com/ingest/v1/envelope",\n  release: "1.0.0",\n});\nApp({});`,
        lines: [
          `<span class="ck">import</span> { <span class="cf">init</span> } <span class="ck">from</span> <span class="cs">"@openrum/wechat-miniprogram"</span>;`,
          ``,
          `<span class="cf">init</span>({`,
          `  <span class="cp">dsn</span>: <span class="cs">"https://KEY@rum.example.com/ingest/v1/envelope"</span>,`,
          `  <span class="cp">release</span>: <span class="cs">"1.0.0"</span>,`,
          `});`,
          `<span class="cf">App</span>({});`,
        ],
      },
    },
  ];
}
