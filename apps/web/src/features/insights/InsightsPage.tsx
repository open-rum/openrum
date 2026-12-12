import { tr, formatLocale } from "@/i18n";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import {
  ActivityIcon,
  ArrowUpRightIcon,
  BugIcon,
  GaugeIcon,
  LightbulbIcon,
  ServerIcon,
} from "lucide-react";
import { useMemo } from "react";
import { AsyncError } from "@/components/ui/AsyncState";
import {
  ConsolePage,
  ConsolePageContent,
  ConsolePageHeader,
} from "@/components/layout/ConsolePage";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { getBehaviorAnalytics } from "@/lib/api/analytics";
import { getAPIs } from "@/lib/api/apis";
import { getOverview } from "@/lib/api/client";
import { getPerformance } from "@/lib/api/performance";
import { useRouteProject } from "@/lib/projects/useRouteProject";
import type { Project } from "@/lib/api/projects";
import { rollingRangeEnd } from "@/lib/filters/timeRange";

type Insight = {
  id: string;
  eyebrow: string;
  title: string;
  evidence: string;
  explanation: string;
  href: string;
  linkLabel: string;
  icon: typeof ActivityIcon;
  tone: "neutral" | "warning" | "critical";
};

export function InsightsPage() {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const { project, isLoading } = useRouteProject(projectId);
  if (isLoading) return <InsightsSkeleton />;
  if (!project) {
    return (
      <ConsolePage width="wide">
        <EmptyState
          icon={LightbulbIcon}
          title={tr("尚未接入项目")}
          description={tr("接入行为、错误、性能与 API 数据后即可生成可验证洞察。")}
        />
      </ConsolePage>
    );
  }
  return <ProjectInsights project={project} />;
}

function ProjectInsights({ project }: { project: Project }) {
  const to = useMemo(() => rollingRangeEnd(), []);
  const from = useMemo(() => new Date(to.getTime() - 24 * 60 * 60 * 1000), [to]);
  const overview = useQuery({
    queryKey: ["insights-overview", project.id, from, to],
    queryFn: ({ signal }) => getOverview({ projectId: project.id, from, to }, signal),
  });
  const behavior = useQuery({
    queryKey: ["insights-behavior", project.id, from, to],
    queryFn: ({ signal }) =>
      getBehaviorAnalytics({ projectId: project.id, from, to, dimension: "country" }, signal),
  });
  const performance = useQuery({
    queryKey: ["insights-performance", project.id, from, to],
    queryFn: ({ signal }) =>
      getPerformance({ projectId: project.id, from, to, metric: "LCP" }, signal),
  });
  const apis = useQuery({
    queryKey: ["insights-apis", project.id, from, to],
    queryFn: ({ signal }) =>
      getAPIs({ projectId: project.id, from, to, methods: [], sort: "failures" }, signal),
  });
  const all = [overview, behavior, performance, apis];
  const loading = all.some((item) => item.isLoading);
  const insights = buildInsights({
    projectId: project.id,
    from,
    to,
    overview: overview.data,
    behavior: behavior.data,
    performance: performance.data,
    apis: apis.data,
  });
  return (
    <ConsolePage width="wide">
      <ConsolePageHeader
        title={tr("洞察")}
        description={tr("基于明确指标列出值得关注的变化，并可跳转到对应时间与分群的原始数据。")}
      />
      <ConsolePageContent className="grid gap-6">
        <div className="insights-summary">
          <div>
            <span>{tr("分析范围")}</span>
            <strong>{tr("过去 24 小时")}</strong>
          </div>
          <div>
            <span>{tr("生成方式")}</span>
            <strong>{tr("确定性规则")}</strong>
          </div>
          <p>{tr("这里没有黑盒评分；每条结论都展示样本、阈值或周期变化。")}</p>
        </div>
        {loading ? <InsightsSkeleton compact /> : null}
        {!loading && all.every((item) => item.error) ? (
          <AsyncError
            error={overview.error}
            title={tr("洞察暂不可用")}
            remediation={tr("基础数据仍可从分析、错误、性能与 API 页面分别查看。")}
            onRetry={() => all.forEach((item) => void item.refetch())}
          />
        ) : null}
        {insights.length ? (
          <section className="insight-grid" aria-label={tr("有证据的产品洞察")}>
            {insights.map((insight) => {
              const Icon = insight.icon;
              return (
                <article className="insight-card" data-tone={insight.tone} key={insight.id}>
                  <div className="insight-card__icon">
                    <Icon />
                  </div>
                  <div className="insight-card__body">
                    <span>{insight.eyebrow}</span>
                    <h2>{insight.title}</h2>
                    <strong>{insight.evidence}</strong>
                    <p>{insight.explanation}</p>
                  </div>
                  <a href={insight.href}>
                    {insight.linkLabel}
                    <ArrowUpRightIcon />
                  </a>
                </article>
              );
            })}
          </section>
        ) : null}
      </ConsolePageContent>
    </ConsolePage>
  );
}

function buildInsights(input: {
  projectId: string;
  from: Date;
  to: Date;
  overview?: Awaited<ReturnType<typeof getOverview>>;
  behavior?: Awaited<ReturnType<typeof getBehaviorAnalytics>>;
  performance?: Awaited<ReturnType<typeof getPerformance>>;
  apis?: Awaited<ReturnType<typeof getAPIs>>;
}) {
  const result: Insight[] = [];
  const range = new URLSearchParams({ from: input.from.toISOString(), to: input.to.toISOString() });
  const topEvent = input.behavior?.catalog[0];
  if (input.behavior && topEvent) {
    const parameters = new URLSearchParams(range);
    parameters.set("eventKind", topEvent.kind);
    parameters.set("eventName", topEvent.name);
    result.push({
      id: "behavior",
      eyebrow: tr("用户行为"),
      title: tr("{0} 是当前最常见事件", eventName(topEvent.kind, topEvent.name)),
      evidence: tr(
        "{0} 次 · {1} 位用户",
        topEvent.metric.events.toLocaleString(formatLocale),
        topEvent.metric.uniqueUsers.toLocaleString(formatLocale),
      ),
      explanation: tr(
        "占全部 {0} 个行为事件的 {1}，基于受治理事件目录。",
        input.behavior.totals.events.toLocaleString(formatLocale),
        percent(topEvent.metric.events, input.behavior.totals.events),
      ),
      href: `/projects/${input.projectId}/events?${parameters}`,
      linkLabel: tr("查看事件样本"),
      icon: ActivityIcon,
      tone: "neutral",
    });
  }
  const topIssue = input.overview?.topIssues[0];
  if (input.overview && topIssue) {
    const delta = input.overview.comparison.changes.errorRatePoints;
    result.push({
      id: "errors",
      eyebrow: tr("错误"),
      title: topIssue.title,
      evidence: tr(
        "{0} 次 · {1} 位用户{2}",
        topIssue.events.toLocaleString(formatLocale),
        topIssue.users.toLocaleString(formatLocale),
        delta === null ? "" : tr(" · 较上周期 {0} 个百分点", signed(delta * 100)),
      ),
      explanation: tr("按错误事件数排序的首要 Issue；周期变化来自相同长度的上一时段。"),
      href: `/projects/${input.projectId}/issues/${encodeURIComponent(topIssue.fingerprint)}?${range}`,
      linkLabel: tr("查看 Issue 与源码"),
      icon: BugIcon,
      tone: delta !== null && delta > 0 ? "critical" : "neutral",
    });
  }
  const worstRoute = [...(input.performance?.routes ?? [])]
    .filter((route) => route.lcp.p75 !== null)
    .sort((left, right) => (right.lcp.p75 ?? 0) - (left.lcp.p75 ?? 0))[0];
  if (worstRoute) {
    const parameters = new URLSearchParams(range);
    parameters.set("metric", "LCP");
    parameters.set("route", worstRoute.route);
    result.push({
      id: "performance",
      eyebrow: tr("性能"),
      title: worstRoute.lcp.sufficient
        ? tr("{0} 的 LCP 最慢", worstRoute.route || tr("未知页面"))
        : tr("{0} 的 LCP 样本不足", worstRoute.route || tr("未知页面")),
      evidence: tr(
        "P75 {0} ms · {1} 个样本",
        Math.round(worstRoute.lcp.p75 ?? 0),
        worstRoute.lcp.samples.toLocaleString(formatLocale),
      ),
      explanation: worstRoute.lcp.sufficient
        ? tr("基于真实用户 LCP 样本按页面比较；仅在达到样本阈值时下性能结论。")
        : tr("当前仅 {0} 个样本，展示测量值但不据此下性能结论。", worstRoute.lcp.samples),
      href: `/projects/${input.projectId}/performance?${parameters}`,
      linkLabel: tr("查看性能样本"),
      icon: GaugeIcon,
      tone: worstRoute.lcp.sufficient && (worstRoute.lcp.p75 ?? 0) > 2500 ? "warning" : "neutral",
    });
  }
  const failingAPI = [...(input.apis?.endpoints ?? [])].sort(
    (left, right) => right.failures - left.failures,
  )[0];
  if (failingAPI) {
    const parameters = new URLSearchParams(range);
    parameters.set("sort", "failures");
    parameters.set("method", failingAPI.method);
    parameters.set("url", failingAPI.url);
    result.push({
      id: "api",
      eyebrow: "API",
      title:
        failingAPI.failures > 0
          ? tr("{0} {1} 失败最多", failingAPI.method, failingAPI.url)
          : tr("{0} {1} 请求量最高", failingAPI.method, failingAPI.url),
      evidence: tr(
        "{0} 次失败 / {1} 次请求 · P95 {2} ms",
        failingAPI.failures.toLocaleString(formatLocale),
        failingAPI.requests.toLocaleString(formatLocale),
        Math.round(failingAPI.p95 ?? 0),
      ),
      explanation:
        failingAPI.failures > 0
          ? tr("按失败请求数排序，失败包含网络错误与 5xx；4xx 单独统计。")
          : tr("当前范围没有失败样本，因此只展示请求量与延迟，不下异常结论。"),
      href: `/projects/${input.projectId}/apis?${parameters}`,
      linkLabel: tr("查看请求样本"),
      icon: ServerIcon,
      tone: failingAPI.failures > 0 ? "warning" : "neutral",
    });
  }
  return result;
}

function InsightsSkeleton({ compact = false }: { compact?: boolean }) {
  const content = (
    <div className={compact ? "insight-grid" : "behavior-page"} aria-label={tr("正在生成洞察")}>
      <Skeleton className="h-52" />
      <Skeleton className="h-52" />
      <Skeleton className="h-52" />
      <Skeleton className="h-52" />
    </div>
  );
  return compact ? content : <ConsolePage width="wide">{content}</ConsolePage>;
}
function percent(value: number, total: number) {
  return total ? `${((value / total) * 100).toFixed(1)}%` : "0%";
}
function signed(value: number) {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}`;
}
function eventName(kind: string, name: string) {
  return kind === "page_view" ? tr("页面访问") : kind === "click" ? tr("元素点击") : name;
}
