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

> OpenRUM is an open-source, self-hosted frontend monitoring (RUM) platform with a built-in Model Context Protocol (MCP) server for AI-powered debugging. Its Browser SDK captures JavaScript errors, Core Web Vitals, API failures and latency, structured logs, and user sessions for investigation in the OpenRUM Console or via MCP.

OpenRUM is in Alpha. It supports single-node deployment (Docker Compose) and distributed deployment (Kubernetes + Helm). The official documentation covers installation, SDK integration, operations, and the data collected by the SDK.

## English documentation

- [Introduction](${url("/docs/")}): Product overview, core capabilities, and architecture.
- [Self-hosting overview](${url("/docs/self-hosting/overview/")}): Choose a deployment method.
- [Browser SDK](${url("/docs/sdk/browser/")}): Instrument a web app and verify that it sends events.
- [Source Maps](${url("/docs/sdk/source-maps/")}): Upload Source Maps and restore readable stack traces.
- [Privacy](${url("/docs/self-hosting/security/privacy/")}): Review collection and redaction boundaries.

## Blog

- [All English posts](${url("/blog/")}): Product updates, technical deep dives, and notes from the OpenRUM team.
${englishBlogLines}

## 简体中文文档

- [介绍](${url("/zh/docs/")})：了解 OpenRUM 的核心能力与运行架构。
- [自部署概览](${url("/zh/docs/self-hosting/overview/")})：比较单机部署（Docker Compose）和分布式部署（Kubernetes + Helm）。
- [浏览器 SDK](${url("/zh/docs/sdk/browser/")})：接入前端应用并验证事件上报。
- [Source Map 接入](${url("/zh/docs/sdk/source-maps/")})：上传 Source Map 并还原可读的错误堆栈。
- [隐私](${url("/zh/docs/self-hosting/security/privacy/")})：查看数据采集和脱敏边界。

## 博客

- [全部中文文章](${url("/zh/blog/")})：关于 OpenRUM 的产品动态、技术实践与开发思考。
${chineseBlogLines}
`;
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
