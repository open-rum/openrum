import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import tailwindcss from "@tailwindcss/vite";
import { remarkVersions } from "./src/lib/versions.mjs";

const site = process.env.PUBLIC_SITE_URL || "https://openrum.dev";
const repository = process.env.PUBLIC_REPOSITORY_URL || "https://github.com/open-rum/openrum";
const locales = {
  root: { label: "English", lang: "en" },
  zh: { label: "简体中文", lang: "zh-CN" },
};

export default defineConfig({
  // Local development was one tutorial split over four pages plus a generated reference. It is
  // one page now; the old addresses keep working and land on the matching section.
  redirects: {
    "/docs/getting-started/local-development/connect-app":
      "/docs/getting-started/local-development/#connect-the-example-app",
    "/docs/getting-started/local-development/workflow":
      "/docs/getting-started/local-development/#day-to-day-development",
    "/docs/getting-started/local-development/cli":
      "/docs/getting-started/local-development/#the-openrum-command",
    "/docs/contributing/local-development": "/docs/getting-started/local-development/",
    "/zh/docs/getting-started/local-development/connect-app":
      "/zh/docs/getting-started/local-development/#连接示例应用",
    "/zh/docs/getting-started/local-development/workflow":
      "/zh/docs/getting-started/local-development/#日常开发",
    "/zh/docs/getting-started/local-development/cli":
      "/zh/docs/getting-started/local-development/#openrum-命令",
    "/zh/docs/contributing/local-development": "/zh/docs/getting-started/local-development/",
    "/docs/getting-started/create-first-project": "/docs/sdk/browser/",
    "/zh/docs/getting-started/create-first-project": "/zh/docs/sdk/browser/",
    "/docs/introduction": "/docs/",
    "/zh/docs/introduction": "/zh/docs/",
    // The Operate group folded its dependency runbooks, data lifecycle and object storage pages
    // into the pages they belonged to; the old addresses land on the matching section.
    "/docs/self-hosting/postgres": "/docs/self-hosting/dependencies/#postgresql",
    "/docs/self-hosting/clickhouse": "/docs/self-hosting/dependencies/#clickhouse",
    "/docs/self-hosting/kafka": "/docs/self-hosting/dependencies/#kafka",
    "/docs/self-hosting/redis": "/docs/self-hosting/dependencies/#redis",
    "/docs/self-hosting/object-storage":
      "/docs/self-hosting/object-storage-setup/#operate-and-recover",
    "/docs/self-hosting/data-lifecycle": "/docs/self-hosting/storage-pressure/#retention-policy",
    "/zh/docs/self-hosting/postgres": "/zh/docs/self-hosting/dependencies/#postgresql",
    "/zh/docs/self-hosting/clickhouse": "/zh/docs/self-hosting/dependencies/#clickhouse",
    "/zh/docs/self-hosting/kafka": "/zh/docs/self-hosting/dependencies/#kafka",
    "/zh/docs/self-hosting/redis": "/zh/docs/self-hosting/dependencies/#redis",
    "/zh/docs/self-hosting/object-storage":
      "/zh/docs/self-hosting/object-storage-setup/#运维与恢复",
    "/zh/docs/self-hosting/data-lifecycle": "/zh/docs/self-hosting/storage-pressure/#保留策略",
  },
  site,
  output: "static",
  // Docs print release versions as `{versions.browser}` and so on; see src/lib/versions.mjs.
  markdown: { remarkPlugins: [remarkVersions] },
  integrations: [
    {
      name: "openrum:isolate-vite-cache",
      hooks: {
        "astro:config:setup"({ command, config, updateConfig }) {
          if (command === "dev") return;
          // `astro check` / `astro sync` / `astro build` spawn a temporary Vite server
          // under NODE_ENV=production. Keeping their cache separate prevents them from
          // overwriting `astro dev`'s `node_modules/.vite/` with production React stubs
          // (`exports.jsxDEV = void 0`).
          updateConfig({
            vite: {
              cacheDir: fileURLToPath(new URL(`./node_modules/.vite-${command}/`, config.root)),
            },
          });
        },
      },
    },
    react(),
    sitemap({
      i18n: {
        defaultLocale: "root",
        locales: Object.fromEntries(Object.entries(locales).map(([key, { lang }]) => [key, lang])),
      },
      filter: (url) => {
        const { pathname } = new URL(url);
        return (
          !/^\/design(?:\/|$)/.test(pathname) && !pathname.endsWith("/self-hosting/kubernetes/")
        );
      },
    }),
    starlight({
      title: "OpenRUM",
      description:
        "Open-source, self-hosted multi-platform Real User Monitoring (RUM) for Web, iOS, Android, React Native, and WeChat Mini Programs — lightweight, high-throughput, and AI-ready with built-in MCP.",
      defaultLocale: "root",
      locales,
      customCss: ["./src/styles/global.css", "./src/styles/docs.css"],
      components: {
        Head: "./src/components/DocsHead.astro",
        Footer: "./src/components/DocsFooter.astro",
        Header: "./src/components/docs/DocsHeader.astro",
        Hero: "./src/components/docs/DocsHero.astro",
        Sidebar: "./src/components/docs/DocsSidebar.astro",
        PageTitle: "./src/components/docs/DocsPageTitle.astro",
        ThemeProvider: "./src/components/docs/DocsThemeProvider.astro",
        ThemeSelect: "./src/components/docs/DocsThemeToggle.astro",
      },
      // Starlight appends the entry's own path, which already starts at
      // src/content/docs/. Repeating it here produced a 404 on every edit link.
      editLink: { baseUrl: `${repository}/edit/main/apps/site/` },
      social: [{ icon: "github", label: "GitHub", href: repository }],
      // Five sections, shown as header tabs; the sidebar lists only the active one.
      // Items are listed in reading order rather than autogenerated, because
      // alphabetical order put Backup and restore ahead of the deployment guide and
      // left readers with no way to tell what comes first. Sections hold groups, and
      // groups hold pages; URLs keep their original directories so moving a page
      // between groups never breaks a link.
      sidebar: [
        {
          label: "Get started",
          translations: { zh: "快速开始", "zh-CN": "快速开始" },
          items: [
            { slug: "docs" },
            {
              label: "Self-hosting",
              translations: { zh: "自部署", "zh-CN": "自部署" },
              collapsed: true,
              items: [
                {
                  slug: "docs/self-hosting/overview",
                  label: "Overview",
                  translations: { zh: "概览", "zh-CN": "概览" },
                },
                {
                  label: "Single-node deployment",
                  translations: { zh: "单机部署", "zh-CN": "单机部署" },
                  collapsed: true,
                  items: [
                    {
                      slug: "docs/self-hosting/docker-production",
                      label: "Install with Docker Compose",
                      translations: {
                        zh: "使用 Docker Compose 安装",
                        "zh-CN": "使用 Docker Compose 安装",
                      },
                    },
                    { slug: "docs/self-hosting/docker-configuration" },
                    { slug: "docs/self-hosting/docker-operations" },
                  ],
                },
                {
                  label: "Distributed deployment",
                  translations: {
                    zh: "分布式部署",
                    "zh-CN": "分布式部署",
                  },
                  collapsed: true,
                  items: [
                    { slug: "docs/getting-started/production-deployment" },
                    { slug: "docs/getting-started/production-deployment/install" },
                    { slug: "docs/getting-started/production-deployment/first-run" },
                    { slug: "docs/self-hosting/helm-configuration" },
                  ],
                },
                { slug: "docs/self-hosting/reverse-proxy" },
                { slug: "docs/self-hosting/go-live-checklist" },
              ],
            },
            {
              label: "Operate",
              translations: { zh: "运维", "zh-CN": "运维" },
              collapsed: true,
              items: [
                { slug: "docs/self-hosting/upgrades" },
                { slug: "docs/self-hosting/backup-restore" },
                { slug: "docs/self-hosting/troubleshooting" },
                { slug: "docs/self-hosting/capacity" },
                { slug: "docs/self-hosting/storage-pressure" },
                { slug: "docs/self-hosting/dependencies" },
                { slug: "docs/self-hosting/object-storage-setup" },
                { slug: "docs/self-hosting/email" },
                {
                  label: "Authentication setup",
                  translations: { zh: "认证配置", "zh-CN": "认证配置" },
                  collapsed: true,
                  items: [
                    { slug: "docs/self-hosting/authentication" },
                    { slug: "docs/getting-started/sign-in" },
                    { slug: "docs/getting-started/sign-in/email-password" },
                    { slug: "docs/getting-started/sign-in/google" },
                    { slug: "docs/getting-started/sign-in/github" },
                    { slug: "docs/getting-started/sign-in/feishu" },
                    { slug: "docs/getting-started/sign-in/dingtalk" },
                    { slug: "docs/getting-started/sign-in/wecom" },
                    { slug: "docs/getting-started/sign-in/oidc" },
                    { slug: "docs/getting-started/sign-in/ldap" },
                  ],
                },
              ],
            },
            {
              label: "Development guide",
              translations: { zh: "开发指南", "zh-CN": "开发指南" },
              collapsed: true,
              items: [
                { slug: "docs/getting-started/local-development" },
                { slug: "docs/contributing" },
              ],
            },
            {
              label: "Architecture",
              translations: { zh: "架构", "zh-CN": "架构" },
              collapsed: true,
              items: [
                { slug: "docs/self-hosting/architecture" },
                { slug: "docs/self-hosting/components" },
                { slug: "docs/self-hosting/event-pipeline" },
                { slug: "docs/self-hosting/data-stores" },
                {
                  label: "Security",
                  translations: { zh: "安全", "zh-CN": "安全" },
                  collapsed: true,
                  items: [
                    { slug: "docs/self-hosting/security/privacy" },
                    { slug: "docs/self-hosting/security/threat-model" },
                    { slug: "docs/self-hosting/security/vulnerability-reporting" },
                  ],
                },
                { slug: "docs/reference/benchmarks" },
              ],
            },
          ],
        },
        {
          label: "SDK",
          translations: { zh: "SDK", "zh-CN": "SDK" },
          items: [
            {
              label: "Browser SDK",
              translations: { zh: "Browser SDK", "zh-CN": "Browser SDK" },
              collapsed: true,
              items: [
                {
                  slug: "docs/sdk/browser",
                  label: "Overview",
                  translations: { zh: "概览", "zh-CN": "概览" },
                },
                { slug: "docs/sdk/browser/react" },
                { slug: "docs/sdk/browser/vue" },
                { slug: "docs/sdk/browser/tanstack-router" },
                { slug: "docs/sdk/browser/nextjs" },
                { slug: "docs/sdk/browser/astro" },
                { slug: "docs/sdk/browser/session-replay" },
              ],
            },
            {
              label: "Android SDK",
              translations: { zh: "Android SDK", "zh-CN": "Android SDK" },
              collapsed: true,
              items: [
                {
                  slug: "docs/sdk/android",
                  label: "Architecture & Guide",
                  translations: { zh: "架构与接入指南", "zh-CN": "架构与接入指南" },
                },
              ],
            },
            {
              label: "iOS SDK",
              translations: { zh: "iOS SDK", "zh-CN": "iOS SDK" },
              collapsed: true,
              items: [
                {
                  slug: "docs/sdk/ios",
                  label: "Architecture & Guide",
                  translations: { zh: "架构与接入指南", "zh-CN": "架构与接入指南" },
                },
              ],
            },
            {
              label: "React Native SDK",
              translations: { zh: "React Native SDK", "zh-CN": "React Native SDK" },
              collapsed: true,
              items: [
                {
                  slug: "docs/sdk/react-native",
                  label: "Quick start",
                  translations: { zh: "快速接入", "zh-CN": "快速接入" },
                },
                {
                  slug: "docs/sdk/react-native/navigation",
                  label: "Expo Router and React Navigation",
                  translations: {
                    zh: "Expo Router 与 React Navigation",
                    "zh-CN": "Expo Router 与 React Navigation",
                  },
                },
                {
                  slug: "docs/sdk/react-native/instrumentation",
                  label: "Errors, events and logs",
                  translations: { zh: "错误、事件与日志", "zh-CN": "错误、事件与日志" },
                },
                {
                  slug: "docs/sdk/react-native/performance",
                  label: "Automatic collection and Mobile Vitals",
                  translations: { zh: "自动采集与移动端性能", "zh-CN": "自动采集与移动端性能" },
                },
                {
                  slug: "docs/sdk/react-native/delivery",
                  label: "Sampling, privacy and offline delivery",
                  translations: { zh: "采样、隐私与离线队列", "zh-CN": "采样、隐私与离线队列" },
                },
                {
                  slug: "docs/sdk/react-native/source-maps",
                  label: "Hermes and Metro Source Maps",
                  translations: {
                    zh: "Hermes 与 Metro Source Map",
                    "zh-CN": "Hermes 与 Metro Source Map",
                  },
                },
                {
                  slug: "docs/sdk/react-native/troubleshooting",
                  label: "Troubleshooting",
                  translations: { zh: "常见问题排查", "zh-CN": "常见问题排查" },
                },
                {
                  slug: "docs/sdk/react-native/native-monitoring",
                  label: "Native monitoring",
                  translations: { zh: "原生监控", "zh-CN": "原生监控" },
                },
                {
                  slug: "docs/sdk/react-native/options-and-api",
                  label: "Options & API",
                  translations: { zh: "配置选项与 API 参考", "zh-CN": "配置选项与 API 参考" },
                },
              ],
            },
            {
              label: "HarmonyOS SDK",
              collapsed: true,
              items: [
                {
                  slug: "docs/sdk/harmonyos",
                  label: "Quick start",
                  translations: { zh: "快速接入", "zh-CN": "快速接入" },
                },
                {
                  slug: "docs/sdk/harmonyos/navigation",
                  label: "Navigation & performance",
                  translations: { zh: "页面与性能", "zh-CN": "页面与性能" },
                },
                {
                  slug: "docs/sdk/harmonyos/instrumentation",
                  label: "Errors & instrumentation",
                  translations: { zh: "异常与业务埋点", "zh-CN": "异常与业务埋点" },
                },
                {
                  slug: "docs/sdk/harmonyos/delivery",
                  label: "Sampling & delivery",
                  translations: { zh: "采样与发送", "zh-CN": "采样与发送" },
                },
                {
                  slug: "docs/sdk/harmonyos/options-and-api",
                  label: "Options & API",
                  translations: { zh: "配置选项与 API", "zh-CN": "配置选项与 API" },
                },
                {
                  slug: "docs/sdk/harmonyos/troubleshooting",
                  label: "Troubleshooting",
                  translations: { zh: "排查问题", "zh-CN": "排查问题" },
                },
              ],
            },
            {
              label: "Flutter SDK",
              collapsed: true,
              items: [
                {
                  slug: "docs/sdk/flutter",
                  label: "Quick start",
                  translations: { zh: "快速接入", "zh-CN": "快速接入" },
                },
                {
                  slug: "docs/sdk/flutter/navigation",
                  label: "Navigation & performance",
                  translations: { zh: "页面与性能", "zh-CN": "页面与性能" },
                },
                {
                  slug: "docs/sdk/flutter/instrumentation",
                  label: "Errors & instrumentation",
                  translations: { zh: "异常与业务埋点", "zh-CN": "异常与业务埋点" },
                },
                {
                  slug: "docs/sdk/flutter/delivery",
                  label: "Sampling & delivery",
                  translations: { zh: "采样与发送", "zh-CN": "采样与发送" },
                },
                {
                  slug: "docs/sdk/flutter/options-and-api",
                  label: "Options & API",
                  translations: { zh: "配置选项与 API", "zh-CN": "配置选项与 API" },
                },
                {
                  slug: "docs/sdk/flutter/troubleshooting",
                  label: "Troubleshooting",
                  translations: { zh: "排查问题", "zh-CN": "排查问题" },
                },
              ],
            },
            {
              label: "WeChat Mini Program SDK",
              translations: { zh: "微信小程序 SDK", "zh-CN": "微信小程序 SDK" },
              collapsed: true,
              items: [
                {
                  slug: "docs/sdk/wechat-miniprogram",
                  label: "Overview & Guide",
                  translations: { zh: "概览与接入指南", "zh-CN": "概览与接入指南" },
                },
                {
                  slug: "docs/sdk/wechat-miniprogram/options-and-api",
                  label: "Options & API",
                  translations: { zh: "配置选项与 API 参考", "zh-CN": "配置选项与 API 参考" },
                },
              ],
            },
            {
              label: "Source Maps",
              translations: { zh: "Source Map", "zh-CN": "Source Map" },
              collapsed: true,
              items: [
                {
                  slug: "docs/sdk/source-maps",
                  label: "Overview",
                  translations: { zh: "概览", "zh-CN": "概览" },
                },
                { slug: "docs/sdk/source-maps/react" },
                { slug: "docs/sdk/source-maps/nextjs" },
              ],
            },
          ],
        },
        {
          label: "MCP",
          translations: { zh: "MCP", "zh-CN": "MCP" },
          items: [{ slug: "docs/product/mcp" }],
        },
        {
          label: "Features",
          translations: { zh: "功能", "zh-CN": "功能" },
          items: [
            {
              slug: "docs/product",
              label: "Overview",
              translations: { zh: "概览", "zh-CN": "概览" },
            },
            {
              label: "Discover and investigate",
              translations: { zh: "发现与排查", "zh-CN": "发现与排查" },
              collapsed: true,
              items: [
                { slug: "docs/product/dashboards" },
                { slug: "docs/product/investigation" },
                { slug: "docs/product/search" },
                { slug: "docs/product/logs" },
                { slug: "docs/product/performance" },
                { slug: "docs/product/api-monitoring" },
              ],
            },
            {
              label: "Behavior analytics",
              translations: { zh: "行为分析", "zh-CN": "行为分析" },
              collapsed: true,
              items: [
                { slug: "docs/product/analytics" },
                { slug: "docs/product/analytics/event-analysis" },
                { slug: "docs/product/analytics/custom-events" },
                { slug: "docs/product/analytics/instrumentation" },
                { slug: "docs/product/analytics/explorations" },
                { slug: "docs/product/analytics/ga4" },
              ],
            },
            {
              label: "Alerts",
              translations: { zh: "告警", "zh-CN": "告警" },
              collapsed: true,
              items: [
                { slug: "docs/product/alerts" },
                { slug: "docs/product/alerts/feishu" },
                { slug: "docs/product/alerts/dingtalk" },
                { slug: "docs/product/alerts/slack" },
                { slug: "docs/product/alerts/webhook" },
              ],
            },
            {
              label: "Project management",
              translations: { zh: "项目管理", "zh-CN": "项目管理" },
              collapsed: true,
              items: [
                { slug: "docs/product/project-settings" },
                { slug: "docs/product/rate-limits" },
                { slug: "docs/product/inbound-filters" },
              ],
            },
            {
              label: "Organizations and permissions",
              translations: { zh: "组织与权限", "zh-CN": "组织与权限" },
              collapsed: true,
              items: [
                { slug: "docs/product/organizations-and-projects" },
                { slug: "docs/product/roles-permissions" },
                { slug: "docs/product/members-and-accounts" },
              ],
            },
          ],
        },
        {
          label: "Reference",
          translations: { zh: "参考", "zh-CN": "参考" },
          items: [
            { slug: "docs/reference/glossary" },
            { slug: "docs/reference/configuration" },
            { slug: "docs/reference/sdk-options" },
            { slug: "docs/reference/cli" },
            { slug: "docs/reference/event-schema" },
            { slug: "docs/reference/ingest-flags" },
            { slug: "docs/reference/ingest-responses" },
            { slug: "docs/reference/http-api" },
            { slug: "docs/reference/helm-values" },
          ],
        },
      ],
    }),
  ],
  vite: { plugins: [tailwindcss()] },
});
