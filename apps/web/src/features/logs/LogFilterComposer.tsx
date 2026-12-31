import { FilterMenu, FilterRow } from "@/components/filters/FilterMenu";
import {
  clientAttributes,
  routeLabel,
  platformDimensions,
} from "@/components/filters/platformFields";
import type { ReactNode } from "react";
import { useRouteProject } from "@/lib/projects/useRouteProject";
import { isNativeSDKPlatform, type SDKPlatform } from "@/lib/api/projects";
import { tr } from "@/i18n/sessions";
import {
  BugIcon,
  CircleUserRoundIcon,
  FileCode2Icon,
  FingerprintIcon,
  Globe2Icon,
  HashIcon,
  LaptopIcon,
  MonitorSmartphoneIcon,
  PackageIcon,
  RouteIcon,
  ScrollTextIcon,
  TagIcon,
} from "lucide-react";
import {
  SearchQueryInput,
  type SearchQueryError,
  type SearchQueryField,
} from "@/components/filters/SearchQueryInput";
import { logLevels, type LogEntry, type LogFilters } from "@/lib/api/logs";
import { useSearchSuggest } from "@/lib/search/useSearchSuggest";

/** The Logs search: the whole query is `q`, in the shared search language. */
export function LogFilterComposer({
  filters,
  children,
  items,
  error,
  onChange,
}: {
  filters: LogFilters;
  children: ReactNode;
  items?: LogEntry[];
  /** Why the server refused the search, if it did. */
  error?: SearchQueryError;
  onChange: (patch: Partial<LogFilters>) => void;
}) {
  const suggest = useSearchSuggest({
    projectId: filters.projectId,
    dataset: "logs",
    from: new Date(filters.from),
    to: new Date(filters.to),
    environment: filters.environment,
  });
  const { project } = useRouteProject(filters.projectId);
  const sdkPlatform = project?.sdkPlatform;
  const fields = logFields(items, sdkPlatform);
  const apply = (q?: string) => onChange({ q });
  return (
    <FilterRow>
      <FilterMenu
        label={tr("日志筛选")}
        onClear={filters.q ? () => apply() : undefined}
        query={{
          value: filters.q,
          fields,
          dimensions: ["logger", ...platformDimensions],
          suggest,
          onChange: apply,
        }}
      >
        {children}
      </FilterMenu>
      <SearchQueryInput
        key={sdkPlatform}
        ariaLabel={tr("搜索日志")}
        placeholder={tr("搜索日志正文或属性")}
        value={filters.q ?? ""}
        onSubmit={apply}
        fields={fields}
        attributes
        suggest={suggest}
        recentKey={isNativeSDKPlatform(sdkPlatform) ? "logs-" + sdkPlatform : "logs"}
        freeTextLabel={tr("日志正文")}
        error={error}
        shortcuts={[
          {
            label: tr("错误日志"),
            term: "level:[error,fatal]",
            replaces: ({ field }) => field === "level" || field === "severity",
          },
          {
            label: tr("有 Trace"),
            term: "has:trace_id",
            replaces: ({ field, operator }) => field === "trace_id" && operator === "has",
          },
          {
            label: tr("不含调试日志"),
            term: "!level:[debug,trace]",
            replaces: ({ field }) => field === "level" || field === "severity",
          },
        ]}
      />
    </FilterRow>
  );
}

function logFields(items?: LogEntry[], sdkPlatform?: SDKPlatform): SearchQueryField[] {
  const options = (key: keyof LogEntry) =>
    [...new Set(items?.map((item) => String(item[key] ?? "")).filter(Boolean))].map((value) => ({
      value,
      label: value,
    }));
  const fields: SearchQueryField[] = [
    {
      key: "event_id",
      type: "uuid",
      label: tr("日志 ID"),
      hint: tr("定位一条日志"),
      icon: HashIcon,
    },
    {
      key: "level",
      type: "enum",
      label: tr("日志级别"),
      hint: tr("trace、debug、info、warn、error、fatal"),
      aliases: ["severity"],
      icon: BugIcon,
      options: logLevels.map((level) => ({ value: level, label: level.toUpperCase() })),
    },
    {
      key: "message",
      type: "text",
      label: tr("日志正文"),
      hint: tr("在正文中查找，区分大小写"),
      icon: FileCode2Icon,
    },
    {
      key: "logger",
      type: "text",
      label: "Logger",
      hint: tr("日志记录器或模块"),
      icon: ScrollTextIcon,
      options: options("logger"),
    },
    {
      key: "user.id",
      type: "text",
      label: tr("用户 ID"),
      hint: tr("SDK 显式设置的用户标识"),
      aliases: ["userId", "user_id", "user", tr("用户")],
      icon: CircleUserRoundIcon,
      options: options("userId"),
    },
    {
      key: "anonymous_user_id",
      type: "text",
      label: tr("匿名访客 ID"),
      hint: tr("SDK 生成的匿名访客标识"),
      aliases: ["anonymousUserId", "visitor"],
      icon: CircleUserRoundIcon,
      options: options("anonymousUserId"),
    },
    {
      key: "trace_id",
      type: "text",
      label: "Trace ID",
      hint: tr("同一条分布式调用链"),
      aliases: ["traceId"],
      icon: FingerprintIcon,
      options: options("traceId"),
    },
    {
      key: "session_id",
      type: "uuid",
      label: "Session ID",
      hint: tr("一次会话产生的日志"),
      aliases: ["sessionId"],
      icon: HashIcon,
      options: options("sessionId"),
    },
    {
      key: "route",
      type: "text",
      label: routeLabel(sdkPlatform),
      hint: tr("产生日志的页面"),
      icon: RouteIcon,
      options: options("route"),
    },
    {
      key: "release",
      type: "text",
      label: tr("版本"),
      hint: tr("按 Release 定位回归"),
      icon: PackageIcon,
      options: options("release"),
    },
    {
      key: "browser",
      type: "enum",
      label: tr("浏览器"),
      hint: tr("Chrome、Safari、Firefox 等"),
      icon: LaptopIcon,
      options: options("browser"),
    },
    {
      key: "device",
      type: "enum",
      label: tr("设备类型"),
      hint:
        isNativeSDKPlatform(sdkPlatform) && sdkPlatform !== "wechat-miniprogram"
          ? "mobile, tablet"
          : tr("desktop、mobile、tablet"),
      aliases: ["deviceType"],
      icon: MonitorSmartphoneIcon,
      options: options("deviceType"),
    },
    {
      key: "country",
      type: "enum",
      label: tr("国家 / 地区"),
      hint: tr("两位国家代码，例如 CN、US"),
      icon: Globe2Icon,
      options: options("country"),
    },
    {
      key: "attributes.",
      type: "text",
      label: tr("自定义属性"),
      hint: tr("写成 attributes.名称:值"),
      aliases: ["property", tr("属性")],
      icon: TagIcon,
    },
  ];
  if (isNativeSDKPlatform(sdkPlatform))
    fields.splice(
      fields.findIndex((f) => f.key === "browser"),
      1,
      ...clientAttributes(sdkPlatform === "wechat-miniprogram"),
    );
  return fields;
}
