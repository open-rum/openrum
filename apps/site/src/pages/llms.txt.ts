import type { APIRoute } from "astro";
import { getBlogPosts } from "../lib/blog";

export const GET: APIRoute = async ({ site }) => {
  const url = (path: string) => new URL(path, site).href;
  const [englishPosts, chinesePosts] = await Promise.all([getBlogPosts("en"), getBlogPosts("zh")]);

  const englishBlogLines = englishPosts
    .map(
      (post) => `- [${post.entry.data.title}](${url(post.href)}): ${post.entry.data.description}`,
    )
    .join("\n");
  const chineseBlogLines = chinesePosts
    .map(
      (post) => `- [${post.entry.data.title}](${url(post.href)})：${post.entry.data.description}`,
    )
    .join("\n");

  const text = `# OpenRUM

> OpenRUM is an open-source, self-hosted multi-platform Real User Monitoring (RUM) platform with a built-in Model Context Protocol (MCP) server for AI-powered debugging. It provides SDKs for Web browsers, iOS, Android, React Native, Flutter, HarmonyOS, and WeChat Mini Programs to capture errors, Web session replay, Core Web Vitals and mobile launch/frame metrics, API requests, structured logs, and behavior analytics (funnels, paths, retention).

OpenRUM is in Alpha. It supports single-node deployment (Docker Compose) and distributed deployment (Kubernetes + Helm). The official documentation covers installation, multi-platform SDK integration, alerting, MCP setup, operations, and data privacy boundaries.

## English documentation

- [Introduction](${url("/docs/")}): Product overview, core capabilities, and architecture.
- [Self-hosting overview](${url("/docs/self-hosting/overview/")}): Choose single-node (Docker Compose) or distributed (Kubernetes + Helm) deployment.
- [Browser SDK](${url("/docs/sdk/browser/")}): Instrument a web app (JS, React, Vue, Next.js, Astro) and verify events.
- [Web Session Replay](${url("/docs/sdk/browser/session-replay/")}): Capture privacy-masked DOM replays around errors.
- [iOS SDK](${url("/docs/sdk/ios/")}): Monitor iOS launches, crashes (dSYM), frames, and network requests.
- [Android SDK](${url("/docs/sdk/android/")}): Monitor Android launches, crashes, ANRs, ProGuard mapping, and frames.
- [React Native SDK](${url("/docs/sdk/react-native/")}): Monitor Expo and bare React Native JS & opt-in native stability.
- [HarmonyOS SDK](${url("/docs/sdk/harmonyos/")}): Instrument ArkTS screens, exceptions and requests.
- [Flutter SDK](${url("/docs/sdk/flutter/")}): Monitor navigation, Dart exceptions and API timings on Android and iOS.
- [WeChat Mini Program SDK](${url("/docs/sdk/wechat-miniprogram/")}): Monitor Mini Program cold launch, first render, entry scenes, and WeChat runtime versions.
- [Source Maps](${url("/docs/sdk/source-maps/")}): Upload Source Maps via Vite plugin or CLI to restore readable stack traces.
- [Behavior Analytics](${url("/docs/product/analytics/explorations/")}): Analyze custom events, funnels, user paths, and retention.
- [MCP Server](${url("/docs/product/mcp/")}): Connect AI tools like Cursor and Claude to query production telemetry.
- [Privacy](${url("/docs/self-hosting/security/privacy/")}): Review collection and redaction boundaries.

## Blog

- [All English posts](${url("/blog/")}): Product updates, technical deep dives, and notes from the OpenRUM team.
${englishBlogLines}

## 简体中文文档

- [介绍](${url("/zh/docs/")})：了解 OpenRUM 的核心能力与运行架构。
- [自部署概览](${url("/zh/docs/self-hosting/overview/")})：比较单机部署（Docker Compose）和分布式部署（Kubernetes + Helm）。
- [浏览器 SDK](${url("/zh/docs/sdk/browser/")})：接入 Web 应用（JS、React、Vue、Next.js、Astro）并验证事件上报。
- [Web 会话回放](${url("/zh/docs/sdk/browser/session-replay/")})：报错场景下的隐私脱敏 DOM 回放。
- [iOS SDK](${url("/zh/docs/sdk/ios/")})：监控 iOS 启动耗时、崩溃（dSYM）、流畅度与网络请求。
- [Android SDK](${url("/zh/docs/sdk/android/")})：监控 Android 启动、崩溃、ANR、ProGuard 映射与慢帧率。
- [React Native SDK](${url("/zh/docs/sdk/react-native/")})：支持 Expo 与 Bare RN 的 JS 体验及可选原生稳定性监控。
- [HarmonyOS SDK](${url("/zh/docs/sdk/harmonyos/")})：记录鸿蒙应用页面、ArkTS 异常和请求。
- [Flutter SDK](${url("/zh/docs/sdk/flutter/")})：监控 Android 和 iOS 应用的页面切换、Dart 异常和 API 耗时。
- [微信小程序 SDK](${url("/zh/docs/sdk/wechat-miniprogram/")})：监控冷启动、首屏渲染、访问场景值与微信运行环境。
- [Source Map 接入](${url("/zh/docs/sdk/source-maps/")})：通过 Vite 插件或 CLI 上传 Source Map 并还原可读错误堆栈。
- [行为分析](${url("/zh/docs/product/analytics/explorations/")})：自定义事件、漏斗、路径与留存分析。
- [MCP 集成](${url("/zh/docs/product/mcp/")})：接入 Cursor、Claude 等 AI 工具查询线上错误与性能数据。
- [隐私](${url("/zh/docs/self-hosting/security/privacy/")})：查看数据采集和脱敏边界。

## 博客

- [全部中文文章](${url("/zh/blog/")})：关于 OpenRUM 的产品动态、技术实践与开发思考。
${chineseBlogLines}
`;
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
