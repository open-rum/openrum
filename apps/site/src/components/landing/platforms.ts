import { versions } from "../../lib/versions.mjs";

export type PlatformId = "web" | "ios" | "android" | "rn" | "wechat";

export type PlatformMetricBarTile = {
  kind: "bars";
  label: string;
  tag: string;
  value: string;
  unit: string;
  bars: readonly number[];
  highlightFrom: number;
};

export type PlatformSceneTile = {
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
  sampleNote: string;
  leftMetric: {
    label: string;
    tag: string;
    tagGood?: boolean;
    value: string;
    unit: string;
    areaPath: string;
    linePath: string;
    secondLinePath?: string;
    dotX: number;
    dotY: number;
  };
  rightMetric: PlatformMetricBarTile | PlatformSceneTile;
  strip: {
    okLabel: string;
    okValue: string;
    midLabel: string;
    midValue: string;
    endText: string;
  };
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
        copyAria: "复制代码",
        copiedLabel: "已复制",
      }
    : {
        title: "Every platform, one view.",
        lead: "One self-hosted instance for Web, native mobile, and Mini Programs.",
        tabsLabel: "Supported platforms",
        copyAria: "Copy code",
        copiedLabel: "Copied",
      };
}

export function getPlatforms(zh: boolean): PlatformSpec[] {
  return [
    {
      id: "web",
      tabLabel: "Web",
      title: zh ? "Web 浏览器" : "Web",
      req: `v${versions.browser} · JS / TS`,
      pkg: "@openrum/browser",
      docPath: "/sdk/browser/",
      docLabel: zh ? "查看 Browser SDK 文档" : "Browser SDK docs",
      sampleNote: zh
        ? "示例数据 · React / Vue / Next.js / Astro"
        : "Sample data · React / Vue / Next.js / Astro",
      leftMetric: {
        label: "LCP P75",
        tag: "-14%",
        tagGood: true,
        value: "1.28",
        unit: "s",
        areaPath:
          "M 2 34 C 22 30, 38 38, 60 24 C 82 11, 102 26, 126 19 C 148 13, 162 24, 178 18 L 178 48 L 2 48 Z",
        linePath: "M 2 34 C 22 30, 38 38, 60 24 C 82 11, 102 26, 126 19 C 148 13, 162 24, 178 18",
        dotX: 178,
        dotY: 18,
      },
      rightMetric: {
        kind: "bars",
        label: "INP P75",
        tag: "Web Vitals",
        value: "62",
        unit: "ms",
        bars: [58, 62, 70, 56, 66, 54, 48, 52, 42, 36, 32, 34],
        highlightFrom: 9,
      },
      strip: {
        okLabel: "CLS",
        okValue: "0.02",
        midLabel: zh ? "会话回放" : "Replay",
        midValue: "Opt-in",
        endText: "Source Map · Vite",
      },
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
      req: "iOS 15+ · Swift",
      pkg: "open-rum/openrum-ios",
      docPath: "/sdk/ios/",
      docLabel: zh ? "查看 iOS SDK 文档" : "iOS SDK docs",
      sampleNote: zh ? "示例数据 · 零第三方依赖" : "Sample data · Zero dependencies",
      leftMetric: {
        label: zh ? "冷启动 P75" : "Cold start P75",
        tag: "-11%",
        tagGood: true,
        value: "412",
        unit: "ms",
        areaPath:
          "M 2 34 C 20 30, 34 38, 56 24 C 78 10, 100 26, 124 18 C 146 11, 160 24, 178 19 L 178 48 L 2 48 Z",
        linePath: "M 2 34 C 20 30, 34 38, 56 24 C 78 10, 100 26, 124 18 C 146 11, 160 24, 178 19",
        dotX: 178,
        dotY: 19,
      },
      rightMetric: {
        kind: "bars",
        label: zh ? "流畅帧率" : "Frame rate",
        tag: "ProMotion",
        value: "59.4",
        unit: "fps",
        bars: [68, 74, 70, 82, 78, 86, 72, 88, 84, 92, 96, 94],
        highlightFrom: 9,
      },
      strip: {
        okLabel: zh ? "无崩溃" : "Crash-free",
        okValue: "99.94%",
        midLabel: "App Hang",
        midValue: "0.08%",
        endText: "MetricKit · dSYM",
      },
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
      req: "API 21+ · Kotlin",
      pkg: "dev.openrum:openrum-android",
      docPath: "/sdk/android/",
      docLabel: zh ? "查看 Android SDK 文档" : "Android SDK docs",
      sampleNote: zh ? "示例数据 · 崩溃安全磁盘队列" : "Sample data · Crash-safe queue",
      leftMetric: {
        label: zh ? "冷启动 P75" : "Cold start P75",
        tag: "-9%",
        tagGood: true,
        value: "486",
        unit: "ms",
        areaPath:
          "M 2 36 C 22 30, 42 38, 64 24 C 86 12, 108 26, 130 20 C 150 15, 164 24, 178 20 L 178 48 L 2 48 Z",
        linePath: "M 2 36 C 22 30, 42 38, 64 24 C 86 12, 108 26, 130 20 C 150 15, 164 24, 178 20",
        dotX: 178,
        dotY: 20,
      },
      rightMetric: {
        kind: "bars",
        label: zh ? "慢帧率" : "Slow frames",
        tag: "FrameMetrics",
        value: "1.8",
        unit: "%",
        bars: [64, 58, 72, 52, 60, 48, 54, 44, 42, 34, 30, 28],
        highlightFrom: 9,
      },
      strip: {
        okLabel: zh ? "ANR 无忧" : "ANR-free",
        okValue: "99.97%",
        midLabel: zh ? "网络" : "HTTP",
        midValue: "OkHttp",
        endText: "ProGuard / R8",
      },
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
      sampleNote: zh ? "示例数据 · 单项目监控双端" : "Sample data · iOS & Android in one",
      leftMetric: {
        label: zh ? "双端启动 P75" : "Startup P75",
        tag: "iOS / Android",
        value: "510",
        unit: "ms",
        areaPath:
          "M 2 35 C 22 31, 40 38, 62 25 C 84 14, 106 27, 128 21 C 148 16, 162 25, 178 21 L 178 48 L 2 48 Z",
        linePath: "M 2 35 C 22 31, 40 38, 62 25 C 84 14, 106 27, 128 21 C 148 16, 162 25, 178 21",
        secondLinePath:
          "M 2 22 C 22 19, 42 26, 64 16 C 86 9, 108 20, 130 14 C 150 10, 164 18, 178 15",
        dotX: 178,
        dotY: 21,
      },
      rightMetric: {
        kind: "bars",
        label: zh ? "JS 帧率" : "JS FPS",
        tag: "Hermes",
        value: "58.9",
        unit: "fps",
        bars: [72, 78, 74, 84, 80, 82, 76, 86, 88, 90, 92, 91],
        highlightFrom: 9,
      },
      strip: {
        okLabel: zh ? "无崩溃" : "Crash-free",
        okValue: "99.91%",
        midLabel: zh ? "运行" : "Runtime",
        midValue: "Expo Go",
        endText: "Hermes Map",
      },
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
      req: "< 20 KB · npm",
      pkg: "@openrum/wechat-miniprogram",
      docPath: "/sdk/wechat-miniprogram/",
      docLabel: zh ? "查看微信小程序文档" : "WeChat SDK docs",
      sampleNote: zh ? "示例数据 · 兼容 Taro / uni-app" : "Sample data · Works with Taro & uni-app",
      leftMetric: {
        label: zh ? "冷启动 P75" : "Cold start P75",
        tag: "-16%",
        tagGood: true,
        value: "640",
        unit: "ms",
        areaPath:
          "M 2 36 C 22 32, 42 40, 64 25 C 86 12, 108 26, 130 20 C 150 15, 164 24, 178 19 L 178 48 L 2 48 Z",
        linePath: "M 2 36 C 22 32, 42 40, 64 25 C 86 12, 108 26, 130 20 C 150 15, 164 24, 178 19",
        dotX: 178,
        dotY: 19,
      },
      rightMetric: {
        kind: "scenes",
        label: zh ? "访问场景" : "Entry scenes",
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
      strip: {
        okLabel: zh ? "接口成功" : "API ok",
        okValue: "99.82%",
        midLabel: zh ? "依赖" : "Deps",
        midValue: "0",
        endText: zh ? "主分包 Source Map" : "Subpackage Map",
      },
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
