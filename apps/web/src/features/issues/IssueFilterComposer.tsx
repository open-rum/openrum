import { locale } from "@/i18n";
import { tr } from "@/i18n/issues";
import { useCallback } from "react";
import {
  BugIcon,
  CircleDotIcon,
  CircleUserRoundIcon,
  CpuIcon,
  FingerprintIcon,
  Globe2Icon,
  LayersIcon,
  MonitorSmartphoneIcon,
  PackageIcon,
  RouteIcon,
  SmartphoneIcon,
  TagIcon,
  TextSearchIcon,
} from "lucide-react";
import {
  SearchQueryInput,
  type SearchQueryError,
  type SearchQueryField,
} from "@/components/filters/SearchQueryInput";
import { countryLabel, deviceLabel } from "@/features/filters/dimensionLabels";
import type { IssueFilters, IssueOverviewResponse, IssuesResponse } from "@/lib/api/issues";
import { isNativeSDKPlatform, type SDKPlatform } from "@/lib/api/projects";
import { useSearchSuggest } from "@/lib/search/useSearchSuggest";

const LOCAL_FIELDS = new Set(["is", "assigned", "error.source", "error.kind"]);

/**
 * The Issues search: every condition, from title to user and the Issue's own status and
 * assignee, is one query in `q`.
 */
export function IssueFilterComposer({
  projectId,
  sdkPlatform,
  filters,
  facets,
  errorTypes,
  error,
  onChange,
}: {
  projectId: string;
  sdkPlatform?: SDKPlatform;
  filters: IssueFilters;
  facets?: IssuesResponse["facets"];
  errorTypes?: IssueOverviewResponse["errorTypes"];
  /** Why the server refused the search, if it did. */
  error?: SearchQueryError;
  onChange: (patch: { q?: string }) => void;
}) {
  const mobile = isNativeSDKPlatform(sdkPlatform);
  const serverSuggest = useSearchSuggest({
    projectId,
    dataset: "issues",
    from: filters.from,
    to: filters.to,
    environment: filters.environment,
  });
  // is: and assigned: read Issue state, which the server's value index does not hold.
  const suggest = useCallback<typeof serverSuggest>(
    async (field, contains, signal) =>
      LOCAL_FIELDS.has(field.key) ? [] : serverSuggest(field, contains, signal),
    [serverSuggest],
  );
  const placeholder = mobile
    ? sdkPlatform === "android"
      ? tr("搜索错误标题，或输入条件，例如 is:unresolved os:Android release:1.4.2")
      : tr("搜索错误标题，或输入条件，例如 is:unresolved os:iOS release:1.4.2")
    : tr("搜索错误标题，或输入条件，例如 is:unresolved assigned:me browser:Safari");
  return (
    <SearchQueryInput
      ariaLabel={tr("搜索错误问题")}
      placeholder={placeholder}
      value={filters.q ?? ""}
      // An emptied search is kept as q= so the default is:unresolved does not come back.
      onSubmit={(q) => onChange({ q: q ?? "" })}
      fields={issueFields(facets, errorTypes, sdkPlatform)}
      attributes
      suggest={suggest}
      recentKey="issues"
      freeTextLabel={tr("错误标题")}
      error={error}
    />
  );
}

function issueFields(
  facets?: IssuesResponse["facets"],
  errorTypes?: IssueOverviewResponse["errorTypes"],
  sdkPlatform?: SDKPlatform,
): SearchQueryField[] {
  const mobile = isNativeSDKPlatform(sdkPlatform);
  const osOptions =
    sdkPlatform === "react-native"
      ? [
          { value: "iOS", label: "iOS" },
          { value: "Android", label: "Android" },
        ]
      : sdkPlatform === "wechat-miniprogram"
        ? [
            { value: "iOS", label: "iOS" },
            { value: "Android", label: "Android" },
            { value: "HarmonyOS", label: "HarmonyOS" },
            { value: "macOS", label: "macOS" },
            { value: "Windows", label: "Windows" },
          ]
        : sdkPlatform === "ios"
          ? [{ value: "iOS", label: "iOS" }]
          : sdkPlatform === "android"
            ? [{ value: "Android", label: "Android" }]
            : undefined;
  const facetOptions = (
    source: Array<{ value: string; events: number; users: number }> | undefined,
    label: (value: string) => string = (value) => value,
  ) =>
    (source ?? [])
      .filter((option) => option.value)
      .map((option) => ({
        value: option.value,
        label: label(option.value),
        count: option.events,
        countLabel: tr("个错误事件"),
      }));
  const fields: SearchQueryField[] = [
    {
      key: "is",
      type: "enum",
      label: tr("问题状态"),
      hint: tr("待处理（含已回归）、已解决、新问题、未分配等"),
      aliases: ["status", tr("状态")],
      icon: CircleDotIcon,
      equalsOnly: true,
      options: [
        { value: "unresolved", label: tr("待处理（含已回归）") },
        { value: "regressed", label: tr("已回归") },
        { value: "resolved", label: tr("已解决") },
        { value: "ignored", label: tr("已忽略") },
        { value: "new", label: tr("新问题（首次发生在所选时间内）") },
        { value: "unassigned", label: tr("未分配") },
        { value: "assigned", label: tr("已分配") },
      ],
    },
    {
      key: "assigned",
      type: "enum",
      label: tr("负责人"),
      hint: tr("assigned:me 为分配给我"),
      aliases: ["assignee", tr("负责人"), tr("分配")],
      icon: CircleUserRoundIcon,
      equalsOnly: true,
      options: [
        { value: "me", label: tr("分配给我") },
        { value: "none", label: tr("未分配") },
      ],
    },
    {
      key: "title",
      type: "text",
      label: tr("错误标题"),
      hint: tr("归并后的错误消息"),
      aliases: ["message", "error.message", tr("错误消息")],
      icon: TextSearchIcon,
    },
    {
      key: "error.source",
      type: "enum",
      label: tr("上报来源"),
      hint: tr("由业务代码主动上报"),
      aliases: [tr("自定义错误")],
      icon: TagIcon,
      equalsOnly: true,
      options: [{ value: "custom", label: tr("自定义错误") }],
    },
    {
      key: "error.type",
      type: "text",
      label: tr("错误类型"),
      hint: tr("TypeError、RangeError 等异常类型"),
      aliases: ["errorType", "type", "exception"],
      icon: BugIcon,
      options: (errorTypes ?? []).map((option) => ({
        value: option.value,
        label: option.value,
        count: option.events,
        countLabel: tr("个错误事件"),
      })),
    },
    {
      key: "fingerprint",
      type: "text",
      label: "Fingerprint",
      hint: tr("精确定位一个错误问题"),
      aliases: ["issue", tr("指纹")],
      icon: FingerprintIcon,
    },
    {
      key: "user.id",
      type: "text",
      label: tr("用户 ID"),
      hint: tr("SDK 设置的 user.id，需读取原始事件"),
      aliases: ["userId", "user", tr("用户")],
      icon: CircleUserRoundIcon,
    },
    {
      key: "anonymous_user_id",
      type: "text",
      label: tr("匿名访客 ID"),
      hint: tr("SDK 生成的匿名访客标识，需读取原始事件"),
      aliases: ["visitor", tr("访客")],
      icon: CircleUserRoundIcon,
    },
    {
      key: "release",
      type: "text",
      label: tr("版本"),
      hint: tr("按 Release 定位错误回归"),
      icon: PackageIcon,
      options: facetOptions(facets?.releases),
    },
    {
      key: "os",
      type: "enum",
      label: tr("操作系统"),
      hint: mobile ? tr("iOS、Android 等") : tr("macOS、Windows、iOS、Android 等"),
      aliases: [tr("系统")],
      icon: CpuIcon,
      options: osOptions,
    },
  ];
  if (mobile) {
    fields.push(
      {
        key: "dist",
        type: "enum",
        label: tr("构建 (Dist)"),
        hint: tr("按构建产物区分（如 ios-142、android-142）"),
        icon: LayersIcon,
      },
      {
        key: "attributes.device.model",
        type: "text",
        label: tr("机型"),
        hint: tr("如 iPhone 15 Pro、Pixel 8，需读取原始事件"),
        icon: SmartphoneIcon,
      },
    );
  } else {
    fields.push({
      key: "browser",
      type: "enum",
      label: tr("浏览器"),
      hint: tr("Chrome、Safari、Firefox 等"),
      icon: MonitorSmartphoneIcon,
      options: facetOptions(facets?.browsers),
    });
  }
  fields.push(
    {
      key: "device",
      type: "enum",
      label: tr("设备类型"),
      hint: mobile ? tr("mobile、tablet") : tr("desktop、mobile、tablet"),
      aliases: ["deviceType"],
      icon: MonitorSmartphoneIcon,
      options: facetOptions(facets?.deviceTypes, deviceLabel),
    },
    {
      key: "country",
      type: "enum",
      label: tr("国家 / 地区"),
      hint: tr("两位国家代码，例如 CN、US"),
      icon: Globe2Icon,
      options: facetOptions(facets?.countries, countryLabel),
    },
    {
      key: "route",
      type: "text",
      label: mobile ? tr("页面 / Screen") : tr("页面 Route"),
      hint: mobile ? tr("SDK 上报的页面或屏幕名称") : tr("SDK 上报的页面路由"),
      icon: RouteIcon,
    },
    {
      key: "attributes.",
      type: "text",
      label: tr("自定义属性"),
      hint: tr("写成 attributes.名称:值，需读取原始事件"),
      aliases: ["property", tr("属性")],
      icon: TagIcon,
    },
  );
  if (sdkPlatform === "wechat-miniprogram") {
    const zh = locale === "zh";
    for (const [key, label] of [
      ["version", zh ? "微信版本" : "WeChat version"],
      ["library", zh ? "基础库版本" : "Base library"],
      ["scene", zh ? "访问场景值" : "Entry scene code"],
    ] as const) {
      fields.push({
        key: "attributes.tag.wx." + key,
        label,
        type: "text",
        icon: TagIcon,
        hint: zh ? "按小程序上报的运行环境筛选" : "Filter by reported Mini Program context",
      });
    }
  }
  if (sdkPlatform === "react-native") {
    const zh = locale === "zh";
    fields.splice(1, 0, {
      key: "error.kind",
      type: "enum",
      label: zh ? "故障分类" : "Failure category",
      hint: zh ? "按 React Native 故障来源筛选" : "Filter React Native failures",
      icon: BugIcon,
      equalsOnly: true,
      options: [
        { value: "js", label: "JavaScript" },
        { value: "crash", label: zh ? "原生崩溃" : "Native crash" },
        { value: "anr", label: "Android ANR" },
        { value: "oom", label: zh ? "已确认 OOM" : "Confirmed OOM" },
      ],
    });
  }
  return fields;
}
