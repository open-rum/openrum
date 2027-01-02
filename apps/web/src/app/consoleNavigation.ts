import { locale, tr } from "@/i18n";
import { LogsIcon, PlugZapIcon } from "lucide-react";
import {
  Bell,
  ChartPieSlice,
  FileCode,
  Gauge,
  GlobeHemisphereEast,
  ListBullets,
  Pulse,
  SquaresFour,
  WarningCircle,
  UsersThree,
} from "@phosphor-icons/react";
// Three unlabelled groups, divided by a hairline: monitoring and investigation,
// behaviour analysis, then configuration and integrations.
export const primaryNavigation = [
  [
    {
      label: tr("仪表盘"),
      icon: SquaresFour,
      to: "/projects/$projectId/overview",
      preserveAnalysisContext: true,
    },
    {
      label: tr("实时"),
      icon: GlobeHemisphereEast,
      to: "/projects/$projectId/realtime",
      preserveAnalysisContext: true,
    },
    {
      label: locale === "en" ? "Issues" : tr("错误"),
      icon: WarningCircle,
      to: "/projects/$projectId/issues",
      preserveAnalysisContext: true,
    },
    {
      label: tr("性能"),
      icon: Gauge,
      to: "/projects/$projectId/performance",
      preserveAnalysisContext: true,
    },
    {
      label: "API",
      icon: Pulse,
      to: "/projects/$projectId/apis",
      preserveAnalysisContext: true,
    },
    {
      label: tr("资源"),
      icon: FileCode,
      to: "/projects/$projectId/resources",
      preserveAnalysisContext: true,
    },
    {
      label: tr("日志"),
      icon: LogsIcon,
      to: "/projects/$projectId/logs",
      preserveAnalysisContext: true,
    },
    {
      label: tr("会话"),
      icon: UsersThree,
      to: "/projects/$projectId/sessions",
      preserveAnalysisContext: true,
    },
  ],
  [
    {
      label: tr("事件"),
      icon: ListBullets,
      to: "/projects/$projectId/events",
      preserveAnalysisContext: true,
    },
    {
      label: tr("分析"),
      icon: ChartPieSlice,
      to: "/projects/$projectId/analytics",
      preserveAnalysisContext: true,
    },
  ],
  [
    { label: tr("告警"), icon: Bell, to: "/projects/$projectId/alerts" },
    { label: tr("集成"), icon: PlugZapIcon, to: "/projects/$projectId/integrations" },
  ],
] as const;

export function projectNavigation(platform?: string) {
  return platform === "harmonyos" || platform === "flutter" || platform === "wechat-miniprogram"
    ? primaryNavigation.map((group) =>
        group.filter((item) => item.to !== "/projects/$projectId/resources"),
      )
    : primaryNavigation;
}
