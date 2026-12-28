import { tr } from "@/i18n";
// One route-backed group: keep existing deep links while presenting a single sidebar entry.
export const projectDataSettings = [
  {
    key: "sampling",
    path: "/settings/project/$projectId/sampling",
    label: tr("采样配置"),
  },
  {
    key: "quota",
    path: "/settings/project/$projectId/quota",
    label: tr("速率限制"),
  },
  {
    key: "filters",
    path: "/settings/project/$projectId/filters",
    label: tr("入站过滤"),
  },
  {
    key: "api-capture",
    path: "/settings/project/$projectId/api-capture",
    label: tr("API 采集"),
  },
  {
    key: "url-rules",
    path: "/settings/project/$projectId/url-rules",
    label: tr("URL 归一化"),
  },
  {
    key: "scrubbing",
    path: "/settings/project/$projectId/scrubbing",
    label: tr("隐私脱敏"),
  },
  {
    key: "replay",
    path: "/settings/project/$projectId/replay",
    label: tr("会话回放"),
  },
] as const;

export type ProjectDataSection = (typeof projectDataSettings)[number]["key"];
