import { clientAttributes, routeLabel } from "@/components/filters/platformFields";
import { FilterRow } from "@/components/filters/FilterMenu";
import { tr } from "@/i18n/sessions";
import {
  BracesIcon,
  CircleUserRoundIcon,
  Clock3Icon,
  Globe2Icon,
  HashIcon,
  MonitorSmartphoneIcon,
  MonitorIcon,
  GlobeIcon,
  MousePointerClickIcon,
  PackageIcon,
  RouteIcon,
  TagIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  SearchQueryInput,
  type SearchQueryError,
  type SearchQueryField,
  type SearchQueryShortcut,
} from "@/components/filters/SearchQueryInput";
import { isNativeSDKPlatform, type SDKPlatform } from "@/lib/api/projects";
import type { SessionFilters, SessionsResponse } from "@/lib/api/sessions";
import { SessionFilterMenu } from "./SessionFilterMenu";
import { useSearchSuggest } from "@/lib/search/useSearchSuggest";

/** The Sessions search: event conditions match when any event of the session does. */
export function SessionFilterComposer({
  sdkPlatform,
  filters,
  facets,
  sessions,
  error,
  onChange,
}: {
  sdkPlatform?: SDKPlatform;
  filters: SessionFilters;
  facets?: SessionsResponse["facets"];
  sessions?: SessionsResponse["sessions"];
  /** Why the server refused the search, if it did. */
  error?: SearchQueryError;
  onChange: (patch: Partial<SessionFilters>) => void;
}) {
  const suggest = useSearchSuggest({
    projectId: filters.projectId,
    dataset: "sessions",
    from: filters.from,
    to: filters.to,
    environment: filters.environment,
  });
  const web = !isNativeSDKPlatform(sdkPlatform);
  const fields = sessionFields(facets, sessions, sdkPlatform);
  const shortcut = (key: string, value: string, label = value): SearchQueryShortcut => ({
    label,
    term: key + ":" + value,
    replaces: ({ field }) => field === key,
  });
  const shortcuts =
    sdkPlatform === "flutter" ||
    sdkPlatform === "react-native" ||
    sdkPlatform === "wechat-miniprogram"
      ? ["iOS", "Android", ...(sdkPlatform !== "react-native" ? ["HarmonyOS"] : [])].map((os) =>
          shortcut("os", os),
        )
      : [
          shortcut("device", "mobile", tr("移动端")),
          web
            ? shortcut("device", "desktop", tr("桌面端"))
            : shortcut("device", "tablet", tr("平板")),
        ];
  return (
    <FilterRow>
      <SessionFilterMenu
        web={web}
        fields={fields}
        filters={filters}
        suggest={suggest}
        onChange={onChange}
      />
      <SearchQueryInput
        ariaLabel={tr("搜索会话")}
        placeholder={tr("搜索会话、用户或页面")}
        value={filters.q ?? ""}
        onSubmit={(q) => onChange({ q, page: 1 })}
        fields={fields}
        attributes
        suggest={suggest}
        recentKey={web ? "sessions" : "sessions-" + sdkPlatform}
        freeTextLabel={tr("会话、用户、页面、错误")}
        error={error}
        shortcuts={shortcuts}
      />
    </FilterRow>
  );
}

function sessionFields(
  facets?: SessionsResponse["facets"],
  sessions?: SessionsResponse["sessions"],
  platform?: SDKPlatform,
): SearchQueryField[] {
  const web = !isNativeSDKPlatform(platform);
  const wechat = platform === "wechat-miniprogram";
  const singleOS = platform === "harmonyos" || platform === "ios" || platform === "android";
  const routes = new Set(
    sessions?.flatMap((session) => [session.entryRoute, session.exitRoute]).filter(Boolean),
  );
  const facetOptions = (source?: { value: string; sessions: number }[]) =>
    (source ?? [])
      .filter((option) => option.value)
      .map((option) => ({
        value: option.value,
        label: option.value,
        count: option.sessions,
        countLabel: tr("个会话"),
      }));
  const fields: SearchQueryField[] = [
    {
      key: "route",
      type: "text",
      label: routeLabel(platform),
      hint: web ? tr("会话经过的 Route 或页面 URL") : tr("SDK 上报的页面或屏幕名称"),
      aliases: ["page"],
      icon: RouteIcon,
      options: [...routes].map((value) => ({ value: value!, label: value! })),
    },
    {
      key: "user.id",
      type: "text",
      label: tr("用户 ID"),
      hint: tr("SDK 设置的 user.id"),
      aliases: ["userId", "user", tr("用户")],
      icon: CircleUserRoundIcon,
    },
    {
      key: "anonymous_user_id",
      type: "text",
      label: tr("匿名访客 ID"),
      hint: tr("SDK 生成的匿名访客标识"),
      aliases: ["visitor", tr("访客")],
      icon: CircleUserRoundIcon,
    },
    {
      key: "session_id",
      type: "uuid",
      label: "Session ID",
      hint: tr("完整的会话 ID"),
      icon: HashIcon,
    },
    {
      key: "event",
      type: "text",
      label: tr("自定义事件"),
      hint: tr("会话中上报过的自定义事件名称"),
      aliases: ["custom", tr("事件名")],
      icon: MousePointerClickIcon,
    },
    {
      key: "error",
      type: "text",
      label: tr("错误消息"),
      hint: tr("会话中出现过的错误消息"),
      icon: TriangleAlertIcon,
    },
    {
      key: "release",
      type: "text",
      label: tr("版本"),
      hint: tr("按 Release 定位回归"),
      icon: PackageIcon,
      options: facetOptions(facets?.releases),
    },
    {
      key: "browser",
      type: "enum",
      label: tr("浏览器"),
      hint: tr("Chrome、Safari、Firefox 等"),
      icon: GlobeIcon,
      options: facetOptions(facets?.browsers),
    },
    {
      key: "os",
      type: "enum",
      label: tr("操作系统"),
      hint: web
        ? tr("macOS、Windows、iOS、Android 等")
        : wechat
          ? "iOS, Android, HarmonyOS, macOS, Windows"
          : platform === "flutter"
            ? "iOS, Android, HarmonyOS"
            : "iOS, Android",
      icon: MonitorIcon,
      options: [...new Set(sessions?.map((session) => session.os))].flatMap((value) =>
        value ? [{ value, label: value }] : [],
      ),
    },
    {
      key: "device",
      type: "enum",
      label: tr("设备类型"),
      hint: web || wechat ? tr("desktop、mobile、tablet") : "mobile, tablet",
      aliases: ["deviceType"],
      icon: MonitorSmartphoneIcon,
      options: facetOptions(facets?.deviceTypes),
    },
    {
      key: "country",
      type: "enum",
      label: tr("国家 / 地区"),
      hint: tr("两位国家代码，例如 CN、US"),
      icon: Globe2Icon,
      options: facetOptions(facets?.countries),
    },
    {
      key: "duration",
      type: "duration",
      label: tr("会话时长"),
      hint: tr("例如 >2m、<30s"),
      aliases: [tr("时长")],
      icon: Clock3Icon,
    },
    {
      key: "events",
      type: "number",
      label: tr("事件数量"),
      hint: tr("会话内的事件总数"),
      icon: BracesIcon,
    },
    {
      key: "errors",
      type: "number",
      label: tr("错误数"),
      hint: tr("会话内的错误事件数"),
      icon: TriangleAlertIcon,
    },
    {
      key: "api_failures",
      type: "number",
      label: tr("API 失败数"),
      hint: tr("失败或状态码 ≥ 400 的请求数"),
      icon: TriangleAlertIcon,
    },
    {
      key: "slowest_api",
      type: "duration",
      label: tr("最慢请求"),
      hint: tr("会话内最慢一次 API 请求的耗时"),
      icon: Clock3Icon,
    },
    {
      key: "poor_vitals",
      type: "number",
      label: tr("体验较差次数"),
      hint: tr("评级为 poor 的 Web Vitals 次数"),
      icon: TriangleAlertIcon,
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

  if (web) return fields;
  const clientFields = fields.filter(
    ({ key }) => key !== "browser" && key !== "poor_vitals" && !(singleOS && key === "os"),
  );
  clientFields.splice(
    clientFields.findIndex((f) => f.key === "device"),
    0,
    ...clientAttributes(wechat),
  );
  return clientFields;
}
