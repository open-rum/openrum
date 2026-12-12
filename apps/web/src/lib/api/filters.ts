import { tr } from "@/i18n/settings";
import { z } from "zod";
import { apiFetch, csrfHeaders } from "@/lib/auth/session";

const protectedRequest = { redirectOnUnauthorized: true } as const;

export type FilterMode = "off" | "dry_run" | "enforced";
export type FilterKind =
  "error_message" | "error_url" | "page_url" | "release" | "user_agent" | "ip";

export type FilterRule = {
  id: string;
  kind: FilterKind;
  pattern: string;
  mode: FilterMode;
  note?: string;
};

export type InboundFilters = {
  /** Keyed by category. The server sends every category, including the off ones. */
  builtin: Record<string, FilterMode>;
  rules: FilterRule[];
};

export const filterModeLabels: Record<FilterMode, string> = {
  off: tr("关闭过滤"),
  dry_run: tr("试运行"),
  enforced: tr("丢弃"),
};

export const filterKindLabels: Record<FilterKind, string> = {
  error_message: tr("错误标题"),
  error_url: tr("堆栈帧地址"),
  page_url: tr("页面地址"),
  release: tr("版本号"),
  user_agent: tr("User-Agent"),
  ip: tr("IP 地址或网段"),
};

export const builtinLabels: Record<string, { title: string; description: string }> = {
  bot: {
    title: tr("机器人流量"),
    description: tr("识别 User-Agent 中的搜索引擎、AI 爬虫、无头浏览器、自动化工具及常见探针。"),
  },
  legacy_browsers: {
    title: tr("旧版浏览器"),
    description: tr("所有 IE，以及 Chrome 60、Firefox 60、Safari 12 和 Edge 79 之前的版本。"),
  },
  extension: {
    title: tr("浏览器扩展错误"),
    description: tr("堆栈指向扩展代码，说明抛错的不是你的页面。"),
  },
  localhost: {
    title: tr("本机页面"),
    description: tr(
      "页面来自 localhost、回环地址或 .local 域名。内网地址（如 10.x）不算在内，它们通常是真实流量。",
    ),
  },
};

export function getInboundFilters(projectId: string, signal?: AbortSignal) {
  return apiFetch<InboundFilters>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/filters`,
    { signal },
    protectedRequest,
  );
}

export function updateInboundFilters(projectId: string, input: InboundFilters) {
  return apiFetch<InboundFilters>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/filters`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify(input),
    },
    protectedRequest,
  );
}

export type FilterWindow = "24h" | "7d";
export type FilterCounts = { enforced: number; dry_run: number };
export type FilterStats = {
  totals: FilterCounts;
  builtin: Record<string, FilterCounts>;
  rules: Record<string, FilterCounts>;
};

export function getFilterStats(projectId: string, window: FilterWindow, signal?: AbortSignal) {
  return apiFetch<FilterStats>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/filters/stats?window=${window}`,
    { signal },
    protectedRequest,
  );
}

// Keep unknown server categories when editing, and show missing categories
// as disabled until the operator explicitly enables them.
export function filterDraft(settings: Partial<InboundFilters>): InboundFilters {
  const builtin: Record<string, FilterMode> = {};
  for (const key of Object.keys(builtinLabels)) builtin[key] = "off";
  return { builtin: { ...builtin, ...settings.builtin }, rules: settings.rules ?? [] };
}

const network = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]);
export function invalidNetwork(rule: FilterRule) {
  return rule.kind === "ip" && !network.safeParse(rule.pattern.trim()).success;
}
