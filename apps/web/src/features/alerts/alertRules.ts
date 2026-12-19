import { tr } from "@/i18n/alerts";
import { formatLocale } from "@/i18n";
import { environmentLabel } from "@/lib/projects/environments";
import {
  alertComparators,
  isResourceAlertMetric,
  type AlertComparator,
  type AlertMetric,
  type AlertRule,
  type AlertRuleInput,
  type DeliveryState,
  type NotificationChannel,
} from "@/lib/api/alerts";
import { resourceTypeLabels, resourceTypes, type ResourceType } from "@/lib/api/resources";

export type MetricDefinition = {
  label: string;
  description: string;
  unit: "count" | "percent" | "ms" | "score";
  domain: AlertDomain;
  unitLabel: string;
  step: number;
};

export const alertDomains = [
  { id: "errors", label: tr("错误与稳定性") },
  { id: "apis", label: tr("API 可用性") },
  { id: "performance", label: tr("页面性能") },
  { id: "resources", label: tr("静态资源与 CDN") },
  { id: "traffic", label: tr("流量与活跃") },
] as const;
export type AlertDomain = (typeof alertDomains)[number]["id"];

export const metricDefinitions: Record<AlertMetric, MetricDefinition> = {
  error_count: {
    domain: "errors",
    label: tr("错误数"),
    description: tr("统计窗口内的错误事件数，按采样率还原"),
    unit: "count",
    unitLabel: tr("次"),
    step: 1,
  },
  error_rate: {
    domain: "errors",
    label: tr("错误率"),
    description: tr("错误事件数占页面浏览量的百分比"),
    unit: "percent",
    unitLabel: "%",
    step: 0.1,
  },
  api_failure_rate: {
    domain: "apis",
    label: tr("API 失败率"),
    description: tr("网络失败和 5xx 响应占全部 API 请求的百分比，不含 4xx"),
    unit: "percent",
    unitLabel: "%",
    step: 0.1,
  },
  lcp_p75: {
    domain: "performance",
    label: "LCP P75",
    description: tr("主要内容加载耗时的 P75，单位毫秒"),
    unit: "ms",
    unitLabel: "ms",
    step: 100,
  },
  resource_failure_rate: {
    domain: "resources",
    label: tr("静态资源失败率"),
    description: tr(
      "加载失败的 JS、CSS、图片、字体等静态资源占全部加载的百分比，成功加载按资源采样率还原",
    ),
    unit: "percent",
    unitLabel: "%",
    step: 0.1,
  },
  resource_p95: {
    domain: "resources",
    label: tr("静态资源加载耗时 P95"),
    description: tr("成功加载的静态资源耗时的 P95，单位毫秒"),
    unit: "ms",
    unitLabel: "ms",
    step: 100,
  },
  inp_p75: {
    domain: "performance",
    label: "INP P75",
    description: tr("页面交互到下一帧绘制耗时的 P75，单位毫秒"),
    unit: "ms",
    unitLabel: "ms",
    step: 50,
  },
  cls_p75: {
    domain: "performance",
    label: "CLS P75",
    description: tr("累积布局偏移分数的 P75"),
    unit: "score",
    unitLabel: tr("分"),
    step: 0.01,
  },
  ttfb_p75: {
    domain: "performance",
    label: "TTFB P75",
    description: tr("从页面请求开始到接收首字节耗时的 P75，单位毫秒"),
    unit: "ms",
    unitLabel: "ms",
    step: 100,
  },
  fcp_p75: {
    domain: "performance",
    label: "FCP P75",
    description: tr("首次内容绘制耗时的 P75，单位毫秒"),
    unit: "ms",
    unitLabel: "ms",
    step: 100,
  },
  api_duration_p95: {
    domain: "apis",
    label: tr("API 请求耗时 P95"),
    description: tr("API 请求耗时的 P95，单位毫秒"),
    unit: "ms",
    unitLabel: "ms",
    step: 100,
  },
  api_4xx_rate: {
    domain: "apis",
    label: tr("API 4xx 响应率"),
    description: tr("HTTP 4xx 响应占全部 API 请求的百分比"),
    unit: "percent",
    unitLabel: "%",
    step: 0.1,
  },
  resource_cache_hit_rate: {
    domain: "resources",
    label: tr("静态资源缓存命中率"),
    description: tr("在成功加载且可读取响应大小的资源中，命中缓存的百分比"),
    unit: "percent",
    unitLabel: "%",
    step: 1,
  },
  page_view_count: {
    domain: "traffic",
    label: tr("页面浏览量"),
    description: tr("统计窗口内的页面浏览量，按采样率还原；没有浏览记录时计为 0"),
    unit: "count",
    unitLabel: tr("次"),
    step: 10,
  },
};

/** Mirrors MinimumResourceAlertSamples in internal/metadata/alerts.go. */
export const MINIMUM_RESOURCE_ALERT_SAMPLES = 20;

/** The threshold a rule starts from when its metric is picked. */
const defaultThresholds: Record<AlertMetric, number> = {
  error_count: 10,
  error_rate: 2,
  api_failure_rate: 5,
  lcp_p75: 2500,
  resource_failure_rate: 5,
  resource_p95: 3000,
  inp_p75: 200,
  cls_p75: 0.1,
  ttfb_p75: 800,
  fcp_p75: 1800,
  api_duration_p95: 1500,
  api_4xx_rate: 10,
  resource_cache_hit_rate: 60,
  page_view_count: 10,
};

/**
 * Switches a draft to another metric with that metric's default threshold. Resource
 * filters only apply to static resource metrics, so another metric drops them.
 */
export function withMetric(input: AlertRuleInput, metric: AlertMetric): AlertRuleInput {
  const resource = isResourceAlertMetric(metric);
  return {
    ...input,
    metric,
    threshold: defaultThresholds[metric],
    resourceType: resource ? input.resourceType : "",
    resourceHost: resource ? input.resourceHost : "",
  };
}

/** A host as the rollup keeps it: trimmed and lowercased, with any port. */
export function normalizeResourceHost(host: string) {
  return host.trim().toLowerCase();
}

/** "JS · cdn.example.com" for a static resource rule's filters, or "". */
export function resourceFilterText(
  rule: Pick<AlertRule, "metric" | "resourceType" | "resourceHost">,
) {
  if (!isResourceAlertMetric(rule.metric)) return "";
  const type = resourceTypes.find((value) => value === rule.resourceType);
  return [type ? resourceTypeLabels[type] : rule.resourceType, rule.resourceHost]
    .filter(Boolean)
    .join(" · ");
}

/** The metric's label with a static resource rule's filters, as notifications show it. */
export function metricText(rule: Pick<AlertRule, "metric" | "resourceType" | "resourceHost">) {
  const filters = resourceFilterText(rule);
  const label = metricDefinitions[rule.metric].label;
  return filters ? `${label}${tr("（")}${filters}${tr("）")}` : label;
}

export const windowOptions = [5, 10, 15, 30, 60] as const;
export const cooldownOptions = [5, 15, 30, 60, 120, 360, 1440] as const;

export const comparatorLabels: Record<AlertComparator, string> = {
  gte: "≥",
  gt: ">",
  lt: "<",
  lte: "≤",
};

export function formatMetricValue(metric: AlertMetric, value: number) {
  const definition = metricDefinitions[metric];
  const rounded = Number.isInteger(value) ? value : Math.round(value * 100) / 100;
  const text = rounded.toLocaleString(formatLocale);
  if (definition.unit === "percent") return `${text}%`;
  if (definition.unit === "ms") return `${text} ms`;
  return text;
}

export function formatDuration(minutes: number) {
  if (minutes % 1440 === 0) return tr("{0} 天", minutes / 1440);
  if (minutes % 60 === 0) return tr("{0} 小时", minutes / 60);
  return tr("{0} 分钟", minutes);
}

/** "错误率 ≥ 2% · 5 分钟窗口" */
export function conditionText(
  rule: Pick<
    AlertRule,
    "metric" | "comparator" | "threshold" | "windowMinutes" | "resourceType" | "resourceHost"
  >,
) {
  return tr(
    "{0} {1} {2} · {3}窗口",
    metricText(rule),
    comparatorLabels[rule.comparator],
    formatMetricValue(rule.metric, rule.threshold),
    formatDuration(rule.windowMinutes),
  );
}

/** The editor's live sentence, based on the last completed fixed window. */
export function ruleSummary(
  input: AlertRuleInput,
  channelNames: string[],
  unavailableChannels = false,
) {
  const scope = input.environment
    ? tr("{0}环境", environmentLabel(input.environment))
    : tr("所有环境合并");
  const condition = `${metricText({ ...input, resourceHost: normalizeResourceHost(input.resourceHost) })} ${comparatorLabels[input.comparator]} ${formatMetricValue(input.metric, input.threshold)}`;
  const target = channelNames.length
    ? tr("通知 {0}", channelNames.join(tr("、")))
    : unavailableChannels
      ? tr("暂无可用通知渠道")
      : tr("只在控制台记录，不发送通知");
  const cooldown = channelNames.length
    ? tr("通知成功后，{0}内不重复通知。", formatDuration(input.cooldownMinutes))
    : "";
  const samples = isResourceAlertMetric(input.metric)
    ? tr("窗口内加载样本少于 {0} 次时不触发。", MINIMUM_RESOURCE_ALERT_SAMPLES)
    : "";
  const lag =
    input.comparator === "lt" || input.comparator === "lte"
      ? tr("延迟 2 分钟评估最近完成的窗口，避免上报延迟误报。")
      : "";
  return tr(
    "当{0}最近完成的 {1}固定窗口内，{2}时，{3}。{4}{5}{6}",
    scope,
    formatDuration(input.windowMinutes),
    condition,
    target,
    cooldown,
    samples,
    lag,
  );
}

/** Mirrors validAlertRule in internal/metadata/alerts.go. Returns field → message. */
export function validateRule(input: AlertRuleInput): Partial<Record<keyof AlertRuleInput, string>> {
  const errors: Partial<Record<keyof AlertRuleInput, string>> = {};
  const name = input.name.trim();
  if (!name) errors.name = tr("请填写规则名称。");
  else if (new TextEncoder().encode(name).length > 120) errors.name = tr("名称过长。");
  if (!alertComparators.includes(input.comparator)) errors.comparator = tr("请选择比较方式。");
  if (!Number.isFinite(input.threshold) || input.threshold < 0 || input.threshold >= 1e12)
    errors.threshold = tr("阈值需为不小于 0 的数字。");
  else if (
    metricDefinitions[input.metric].unit === "percent" &&
    input.metric !== "error_rate" &&
    input.threshold > 100
  )
    errors.threshold = tr("{0}不会超过 100%。", metricDefinitions[input.metric].label);
  if (!(windowOptions as readonly number[]).includes(input.windowMinutes))
    errors.windowMinutes = tr("请选择统计窗口。");
  if (input.cooldownMinutes < 5 || input.cooldownMinutes > 1440)
    errors.cooldownMinutes = tr("冷却时间需在 5 分钟到 1 天之间。");
  if (input.environment && !/^[a-z][a-z0-9_-]{0,63}$/.test(input.environment))
    errors.environment = tr("环境名称不合法。");
  const host = normalizeResourceHost(input.resourceHost);
  if (!isResourceAlertMetric(input.metric) && (input.resourceType || host))
    errors.resourceType = tr("只有静态资源指标可以按资源类型或域名筛选。");
  else if (input.resourceType && !resourceTypes.includes(input.resourceType as ResourceType))
    errors.resourceType = tr("请选择资源类型。");
  if (host && !/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:[0-9]{1,5})?$/.test(host))
    errors.resourceHost = tr("请填写域名，例如 cdn.example.com，可带端口，不含 https:// 或路径。");
  if (input.channelIds.length > maxRuleChannels)
    errors.channelIds = tr("每条规则最多通知 10 个渠道。");
  return errors;
}

export type RuleTemplate = {
  id: string;
  scene: string;
  description: string;
  recommended?: boolean;
  rule: AlertRuleInput;
};

export function ruleTemplates(environment: string): RuleTemplate[] {
  function template(
    id: string,
    name: string,
    scene: string,
    description: string,
    metric: AlertMetric,
    threshold: number,
    windowMinutes: number,
    cooldownMinutes: number,
    options: {
      recommended?: boolean;
      environment?: string;
      resourceType?: ResourceType;
      comparator?: AlertComparator;
    } = {},
  ): RuleTemplate {
    const { recommended, ...ruleOptions } = options;
    return {
      id,
      scene,
      description,
      recommended,
      rule: {
        name,
        metric,
        threshold,
        windowMinutes,
        cooldownMinutes,
        environment,
        comparator: "gte",
        resourceType: "",
        resourceHost: "",
        enabled: true,
        channelIds: [],
        ...ruleOptions,
      },
    };
  }

  return [
    template(
      "error-rate-prod",
      tr("生产错误率飙升"),
      tr("生产基线"),
      tr("监测生产环境错误率，发现影响较广的异常。"),
      "error_rate",
      2,
      5,
      30,
      { recommended: true },
    ),
    template(
      "error-count-low-traffic",
      tr("低流量错误数超标"),
      tr("低流量适用"),
      tr("按错误事件数评估，适用于访问量较低或刚上线的项目。"),
      "error_count",
      10,
      5,
      30,
    ),
    template(
      "error-rate-staging",
      tr("灰度环境错误门禁"),
      tr("灰度守卫"),
      tr("监测灰度发布期间的错误率回归。"),
      "error_rate",
      1,
      10,
      30,
      { environment: "staging" },
    ),

    template(
      "api-failure-prod",
      tr("API 失败率过高"),
      tr("生产基线"),
      tr("监测 API 网络失败和 HTTP 5xx 响应。"),
      "api_failure_rate",
      5,
      10,
      30,
      { recommended: true },
    ),
    template(
      "api-duration-slow",
      tr("API 慢请求 P95"),
      tr("性能基线"),
      tr("监测 API 请求耗时长尾的上升。"),
      "api_duration_p95",
      1500,
      15,
      30,
    ),
    template(
      "api-4xx-spike",
      tr("API 4xx 异常激增"),
      tr("请求异常"),
      tr("监测鉴权错误、请求参数错误或失效路由引起的 4xx 集中响应。"),
      "api_4xx_rate",
      10,
      10,
      30,
    ),

    template(
      "lcp-needs-improvement",
      tr("LCP 体验退化"),
      tr("生产基线"),
      tr("主要内容加载时间达到 Core Web Vitals 的需改进范围。"),
      "lcp_p75",
      2500,
      15,
      60,
      { recommended: true },
    ),
    template(
      "inp-slow",
      tr("INP 交互卡顿"),
      tr("体验基线"),
      tr("监测点击、触摸或键盘交互后的响应延迟。"),
      "inp_p75",
      200,
      15,
      60,
    ),
    template(
      "cls-shift",
      tr("CLS 布局偏移"),
      tr("体验基线"),
      tr("监测页面内容在浏览过程中发生的意外位移。"),
      "cls_p75",
      0.1,
      15,
      60,
    ),
    template(
      "ttfb-slow",
      tr("TTFB 服务端响应慢"),
      tr("性能基线"),
      tr("监测页面请求至接收首字节的延迟。"),
      "ttfb_p75",
      800,
      15,
      60,
    ),
    template(
      "fcp-slow",
      tr("FCP 首屏绘制慢"),
      tr("体验基线"),
      tr("监测页面首次显示内容所需的时间。"),
      "fcp_p75",
      1800,
      15,
      60,
    ),

    template(
      "resource-script-failure",
      tr("JS 脚本加载失败率过高"),
      tr("生产基线"),
      tr("监测关键脚本加载失败，发现白屏或功能不可用的风险。"),
      "resource_failure_rate",
      5,
      10,
      30,
      { resourceType: "script", recommended: true },
    ),
    template(
      "resource-style-failure",
      tr("CSS 样式加载失败率过高"),
      tr("样式可用性"),
      tr("监测样式表加载失败引起的页面显示异常。"),
      "resource_failure_rate",
      5,
      10,
      30,
      { resourceType: "stylesheet" },
    ),
    template(
      "resource-image-failure",
      tr("图片资源大面积裂图"),
      tr("图片可用性"),
      tr("监测图片托管或分发异常导致的图片无法显示。"),
      "resource_failure_rate",
      10,
      15,
      60,
      { resourceType: "image" },
    ),
    template(
      "resource-p95-slow",
      tr("静态资源加载变慢"),
      tr("CDN 性能"),
      tr("监测静态资源加载的长尾延迟。"),
      "resource_p95",
      3000,
      15,
      60,
    ),
    template(
      "resource-cache-hit-drop",
      tr("CDN 缓存命中率下降"),
      tr("CDN 缓存"),
      tr("监测可读取响应大小的成功加载中缓存命中率的下降。"),
      "resource_cache_hit_rate",
      60,
      15,
      60,
      { comparator: "lt" },
    ),

    template(
      "page-view-drop",
      tr("页面访问量骤降"),
      tr("断流监测"),
      tr("适用于持续有访问的项目，零浏览量同样参与评估。"),
      "page_view_count",
      10,
      15,
      60,
      { comparator: "lt" },
    ),
  ];
}

export const noChannelReminder = tr("未勾选外部渠道，触发时仅在控制台记录。");
export const maxRuleChannels = 10;

export function defaultRuleChannelIds(channels: NotificationChannel[]) {
  const enabled = channels.filter((channel) => channel.enabled);
  return enabled.length === 1 ? [enabled[0].id] : [];
}

export function ruleScopeKey(
  rule: Pick<AlertRule, "metric" | "environment" | "resourceType" | "resourceHost">,
) {
  return JSON.stringify([
    rule.metric,
    rule.environment,
    rule.resourceType,
    normalizeResourceHost(rule.resourceHost),
  ]);
}

export function blankRule(environment: string): AlertRuleInput {
  return {
    name: "",
    metric: "error_rate",
    comparator: "gte",
    threshold: 2,
    windowMinutes: 5,
    cooldownMinutes: 30,
    environment,
    resourceType: "",
    resourceHost: "",
    enabled: true,
    channelIds: [],
  };
}

export function uniqueRuleName(name: string, existing: Iterable<string>, label = "") {
  const taken = new Set(existing);
  const encoder = new TextEncoder();
  for (let index = 1; ; index++) {
    const suffix = index === 1 ? label : `${label} ${index}`;
    const characters = Array.from(name);
    while (encoder.encode(characters.join("") + suffix).length > 120) characters.pop();
    const candidate = characters.join("").trimEnd() + suffix;
    if (!taken.has(candidate)) return candidate;
  }
}

export function copyName(name: string, existing: string[]) {
  return uniqueRuleName(name, existing, tr(" 副本"));
}

export const ruleStatusLabels: Record<
  AlertRule["lastStatus"],
  { label: string; tone: "ok" | "danger" | "muted" | "warning" }
> = {
  "": { label: tr("尚未评估"), tone: "muted" },
  ok: { label: tr("未命中阈值"), tone: "ok" },
  breached: { label: tr("命中阈值"), tone: "danger" },
  suppressed: { label: tr("冷却期命中"), tone: "warning" },
  failed: { label: tr("评估失败"), tone: "warning" },
};

export const deliveryStateLabels: Record<
  DeliveryState,
  { label: string; tone: "ok" | "danger" | "muted" | "warning" }
> = {
  delivered: { label: tr("已送达"), tone: "ok" },
  partial: { label: tr("部分失败"), tone: "warning" },
  failed: { label: tr("发送失败"), tone: "danger" },
  pending: { label: tr("等待投递"), tone: "muted" },
  no_channels: { label: tr("仅控制台记录"), tone: "muted" },
  cooldown: { label: tr("冷却期跳过"), tone: "muted" },
};

const errorCodeLabels: Record<string, string> = {
  feishu_sign_invalid: tr("签名校验失败：检查签名密钥是否与飞书机器人一致"),
  feishu_keyword_mismatch: tr("消息不含机器人设置的关键词：把自定义关键词设为 OpenRUM"),
  feishu_ip_not_allowed: tr("机器人开启了 IP 白名单：加入 OpenRUM 服务器的出口 IP"),
  feishu_rate_limited: tr("触发飞书频率限制：每个机器人每分钟最多 100 条"),
  feishu_rejected: tr("飞书拒绝了这条消息"),
  feishu_bad_response: tr("飞书返回了无法识别的响应"),
  dingtalk_sign_invalid: tr("加签校验失败：检查加签密钥是否与钉钉机器人一致"),
  dingtalk_keyword_mismatch: tr("消息不含机器人设置的关键词：把自定义关键词设为 OpenRUM"),
  dingtalk_ip_not_allowed: tr("机器人开启了 IP 白名单：加入 OpenRUM 服务器的出口 IP"),
  dingtalk_rate_limited: tr("触发钉钉频率限制：每个机器人每分钟最多 20 条"),
  dingtalk_token_invalid: tr("钉钉 Webhook 的 access_token 无效或已失效"),
  dingtalk_rejected: tr("钉钉拒绝了这条消息"),
  dingtalk_bad_response: tr("钉钉返回了无法识别的响应"),
  slack_invalid_webhook: tr("Slack Webhook 无效或已被撤销，请重新生成"),
  slack_channel_not_found: tr("Slack 目标频道不存在或已归档"),
  slack_rate_limited: tr("触发 Slack 频率限制，请稍后重试"),
  slack_rejected: tr("Slack 拒绝了这条消息"),
  slack_bad_response: tr("Slack 返回了无法识别的响应"),
  network: tr("网络连接失败"),
  timeout: tr("请求超时"),
  unsafe_url: tr("地址指向内网或不安全的地址，已拦截"),
  secrets_unavailable: tr("实例未配置主密钥，无法解密渠道配置"),
  decrypt_failed: tr("渠道配置无法解密，请重新保存渠道"),
  config_invalid: tr("渠道配置无效，请重新保存渠道"),
  kind_unsupported: tr("这种渠道暂不支持发送"),
};

export function deliveryErrorText(code: string | undefined) {
  if (!code) return tr("发送失败");
  if (errorCodeLabels[code]) return errorCodeLabels[code];
  const http = /^http_(\d{3})$/.exec(code);
  if (http) return tr("目标地址返回 HTTP {0}", http[1]);
  return tr("发送失败");
}
