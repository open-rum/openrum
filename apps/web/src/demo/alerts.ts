import { listDemoProjects } from "./settings";
import { tr } from "@/i18n";
import type {
  AlertMetric,
  AlertRule,
  AlertRuleInput,
  AlertNotification,
  NotificationChannel,
} from "@/lib/api/alerts";
import { ago, project, organization, uuid } from "./storefront";

function initialChannels(organizationId: string) {
  const channels: NotificationChannel[] = [tr("商城值班群"), "Checkout · On-call"].map(
    (name, i) => ({
      id: uuid(20 + i),
      organizationId,
      name,
      kind: i ? "webhook" : "feishu",
      enabled: true,
      ruleCount: 0,
      createdAt: ago(32000),
    }),
  );
  return channels;
}
const seeds: [string, AlertMetric, number, number[]][] = [
  [tr("支付接口失败率"), "api_failure_rate", 2, [8, 9, 22, 23]],
  [tr("结账页脚本异常"), "error_count", 120, [7, 8, 9, 22]],
  [tr("首屏加载耗时"), "lcp_p75", 2500, [5, 6]],
  [tr("交互响应延迟"), "inp_p75", 200, []],
  [tr("商品图片加载异常"), "resource_failure_rate", 1, [12]],
  [tr("页面访问量下降"), "page_view_count", 150, []],
  [tr("预发布接口耗时"), "api_duration_p95", 1200, [15, 16]],
];
function initialAlerts(projectId: string, channels: NotificationChannel[]) {
  const rules: AlertRule[] = seeds.map(([name, metric, threshold, spikes], i) => ({
    id: uuid(30 + i),
    projectId,
    name,
    metric,
    threshold,
    comparator: i === 5 ? "lt" : "gt",
    windowMinutes: 5,
    cooldownMinutes: 30,
    environment: i === 6 ? "staging" : "production",
    resourceType: i === 4 ? "image" : "",
    resourceHost: "",
    enabled: i !== 6,
    channelIds: channels.slice(0, i < 2 ? 2 : 1).map((c) => c.id),
    lastEvaluatedAt: ago(i === 6 ? 70 : 1),
    recentStatuses: Array.from({ length: 24 }, (_, j) => (spikes.includes(j) ? "breached" : "ok")),
    lastStatus: spikes.includes(23) ? "breached" : "ok",
  }));
  const notifications: AlertNotification[] = rules.slice(0, 3).map((rule, i) => {
    const occurredAt = ago([3, 6, 86][i]);
    return {
      ...rule,
      id: uuid(50 + i),
      ruleId: rule.id,
      title: rule.name,
      value: [3.71, 158, 2980][i],
      occurredAt,
      deepLink: `/projects/${projectId}/${["apis", "issues", "performance"][i]}`,
      status: "breached",
      delivery: "delivered",
      deliveries: channels
        .filter((c) => rule.channelIds.includes(c.id))
        .map((c) => ({
          channelId: c.id,
          channelName: c.name,
          channelKind: c.kind,
          status: "sent",
          attempts: 1,
          at: occurredAt,
        })),
    };
  });

  return { rules, notifications };
}
const byOrganization = new Map<string, NotificationChannel[]>();
const byProject = new Map<string, ReturnType<typeof initialAlerts>>();
// Only the current tab can see these changes. Never store channel credentials.
function getAlerts(id: string, channels: NotificationChannel[]) {
  const data = byProject.get(id) ?? initialAlerts(id, channels);
  byProject.set(id, data);
  return data;
}
let sequence = 9000;
export function alerts(
  path: string,
  method: string,
  init: RequestInit,
  organizationId = organization.id,
  projectId = project.id,
) {
  const [resource, id, action] = path.split("/");
  if (resource !== "channels" && resource !== "alerts") return;
  const channels = byOrganization.get(organizationId) ?? initialChannels(organizationId);
  byOrganization.set(organizationId, channels);
  if (resource === "channels" && !action) {
    const rules = listDemoProjects(organizationId).flatMap((p) => getAlerts(p.id, channels).rules);
    if (method === "GET")
      return {
        canManage: true,
        channels: channels.map((c) => ({
          ...c,
          ruleCount: rules.filter((r) => r.channelIds.includes(c.id)).length,
        })),
      };
    const current = channels.find((c) => c.id === id);
    if (method === "DELETE" && current) {
      channels.splice(channels.indexOf(current), 1);
      for (const rule of rules)
        rule.channelIds = rule.channelIds.filter((channel) => channel !== id);
      return null;
    }
    if (method === "POST" || method === "PATCH") {
      const { name, kind, enabled } = JSON.parse(String(init.body)) as Partial<NotificationChannel>;
      if (current)
        return Object.assign(current, {
          name: name ?? current.name,
          enabled: enabled ?? current.enabled,
        });
      if (name && kind) {
        const channel: NotificationChannel = {
          id: uuid(sequence++),
          organizationId,
          name,
          kind,
          enabled: enabled ?? true,
          ruleCount: 0,
          createdAt: ago(0),
        };
        channels.push(channel);
        return channel;
      }
    }
  }
  if (resource !== "alerts") return;
  const { rules, notifications } = getAlerts(projectId, channels);
  if (method === "GET") return { rules, notifications, canManage: true };
  const rule = rules.find((r) => r.id === id);
  if (method === "DELETE" && rule) {
    rules.splice(rules.indexOf(rule), 1);
    return null;
  }
  if (method === "PATCH" && rule)
    return Object.assign(rule, JSON.parse(String(init.body)) as Partial<AlertRuleInput>);
  if (method === "POST" && !id) {
    const created: AlertRule = {
      ...(JSON.parse(String(init.body)) as AlertRuleInput),
      id: uuid(sequence++),
      projectId,
      lastStatus: "",
      recentStatuses: [],
    };
    rules.unshift(created);
    return created;
  }
}
