import { useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { formatLocale } from "@/i18n";
import { tr } from "@/i18n/dashboard";
import { queryFunnel, type FunnelDefinition } from "@/lib/api/analytics";
import type { OverviewFilters } from "@/lib/filters/schema";
import { donutShare } from "@/components/charts/donutData";
import { Skeleton } from "@/components/ui/skeleton";

export function PurchaseFunnel({
  filters,
  steps,
  children,
}: {
  filters: OverviewFilters;
  steps: string[];
  children: ReactNode;
}) {
  const [trend, setTrend] = useState(false);
  const { projectId, from, to, environment } = filters;
  const definition: FunnelDefinition = {
    projectId,
    from,
    to,
    environment,
    dimension: "country",
    windowSeconds: 3600,
    steps: steps.map((name) => ({ kind: "custom", name })),
  };
  const query = useQuery({
    queryKey: ["dashboard-funnel", definition],
    queryFn: ({ signal }) => queryFunnel(definition, signal),
    enabled: !trend,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const first = query.data?.steps[0]?.sessions ?? 0;
  const names: Record<string, string> = {
    view_item: tr("浏览商品"),
    add_to_cart: tr("加入购物车"),
    begin_checkout: tr("开始结账"),
    purchase: tr("完成购买"),
  };
  return (
    <div className="dashboard-funnel flex min-w-0 flex-col gap-3">
      <div className="join self-start">
        {[tr("转化漏斗"), tr("事件趋势")].map((label, i) => (
          <button
            key={label}
            type="button"
            className="btn join-item btn-sm px-2"
            aria-pressed={trend === Boolean(i)}
            onClick={() => setTrend(Boolean(i))}
          >
            {label}
          </button>
        ))}
      </div>
      {trend ? (
        children
      ) : query.isError ? (
        <p className="text-sm text-muted-foreground">{tr("漏斗暂不可用，可切换到事件趋势。")}</p>
      ) : !query.data ? (
        <Skeleton className="h-52" />
      ) : !first ? (
        <p className="text-sm text-muted-foreground">{tr("当前范围没有进入漏斗的会话。")}</p>
      ) : (
        <>
          <ol className="grid gap-3 tabular-nums">
            {query.data.steps.map((step, i) => {
              const rate = i === 0 ? 1 : step.conversionFromFirst;
              const lost = i > 0 ? query.data.steps[i - 1].sessions - step.sessions : 0;
              return (
                <li key={step.index} className="grid gap-1.5">
                  <div className="dashboard-funnel-step flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="font-medium" title={step.name}>
                      {names[step.name] ?? step.name}
                    </span>
                    {i > 0 && (
                      <span className="dashboard-funnel-loss text-xs text-muted-foreground">
                        {tr("流失 {0}", lost.toLocaleString(formatLocale))}
                      </span>
                    )}
                    <span className="ml-auto flex items-baseline gap-2">
                      <span>{step.sessions.toLocaleString(formatLocale)}</span>
                      <span className="w-14 text-right font-medium">
                        {rate === null ? "—" : donutShare(rate)}
                      </span>
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-sm bg-base-200">
                    <div
                      className="h-full rounded-sm bg-[var(--ds-chart-2)]"
                      style={{ width: Math.min(100, (100 * step.sessions) / first) + "%" }}
                    />
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="text-xs text-muted-foreground">
            {tr("同一会话内按序完成，限 1 小时。会话数为估算值，转化率相对首步。")}
          </p>
        </>
      )}
    </div>
  );
}
