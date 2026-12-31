import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { locale, formatLocale } from "@/i18n";
import { getNativeOverview } from "@/lib/api/mobilePerformance";
import type { OverviewFilters } from "@/lib/filters/schema";
import { timeAxis, valueAxis, VALUE_AXIS_MARGIN_TOP } from "@/lib/charts/axes";
import { bucketRows, chartTicks, intervalLabel, timeTickLabel } from "@/lib/charts/timeSeries";
import { useChartWidth } from "@/lib/charts/useChartWidth";
import { useBarRadiusTop } from "@/lib/charts/useBarRadius";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";

const zh = locale === "zh";
const config = {
  crashedSessions: {
    label: zh ? "原生崩溃会话" : "Sessions with native crashes",
    color: "var(--ds-chart-1)",
  },
};
function rate(n: number, d: number) {
  return d > 0 && n >= 0 && n <= d
    ? (n / d).toLocaleString(formatLocale, {
        style: "percent",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : "—";
}

export function NativeHealth({ filters }: { filters: OverviewFilters }) {
  const { data, error } = useQuery({
    queryKey: ["native-overview", filters],
    queryFn: ({ signal }) => getNativeOverview(filters, signal),
  });
  const { ref, width } = useChartWidth(Boolean(data?.native.sessions));
  const radius = useBarRadiusTop();
  if (error)
    return (
      <p role="status" className="text-sm text-base-content/70">
        {zh ? "原生监控数据暂不可用。" : "Native monitoring data is unavailable."}
      </p>
    );
  if (!data?.native.sessions) return null;
  const n = data.native;
  const rows = bucketRows(
    n.trend.map(({ bucket, crashedSessions }) => ({ bucket, crashedSessions })),
    data,
  );
  const metrics = [
    [zh ? "无原生崩溃用户占比" : "Crash-free users", n.users - n.crashedUsers, n.users],
    [zh ? "无原生崩溃会话占比" : "Crash-free sessions", n.sessions - n.crashedSessions, n.sessions],
    ...(n.androidSessions
      ? [
          [
            zh ? "Android ANR 会话占比" : "Android ANR session rate",
            n.anrSessions,
            n.androidSessions,
          ] as const,
        ]
      : []),
  ] as const;
  return (
    <section className="card card-border bg-base-100">
      <div className="card-body gap-4">
        <h2 className="text-base font-semibold">{zh ? "原生稳定性" : "Native stability"}</h2>
        <dl className="grid gap-4 sm:grid-cols-3">
          {metrics.map(([label, num, den]) => (
            <div key={label}>
              <dt className="text-sm text-base-content/70">{label}</dt>
              <dd className="text-xl font-semibold tabular-nums">
                {rate(num, den)}{" "}
                {den > 0 && (
                  <span className="text-xs font-normal text-base-content/70">
                    {num.toLocaleString(formatLocale)} / {den.toLocaleString(formatLocale)}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
        <h3 className="text-sm font-medium">
          {config.crashedSessions.label} · {intervalLabel(data.intervalSeconds)}
        </h3>
        <ChartContainer
          ref={ref}
          config={config}
          className="aspect-auto h-36 w-full"
          aria-label={config.crashedSessions.label}
        >
          <BarChart
            accessibilityLayer
            data={rows}
            margin={{ top: VALUE_AXIS_MARGIN_TOP, right: 0, bottom: 0, left: 0 }}
          >
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="timestamp"
              ticks={chartTicks(rows, width).map((label) => Date.parse(label))}
              interval={0}
              {...timeAxis((v) => {
                const at = Number(v);
                return Number.isFinite(at)
                  ? timeTickLabel(
                      new Date(at).toISOString(),
                      filters.to.getTime() - filters.from.getTime(),
                    )
                  : "";
              })}
            />
            <YAxis allowDecimals={false} {...valueAxis()} />
            <ChartTooltip
              cursor={false}
              content={
                <ChartTooltipContent
                  labelFormatter={(_, items) => {
                    const at = items[0]?.payload?.timestamp;
                    return Number.isFinite(at) ? new Date(at).toLocaleString(formatLocale) : "";
                  }}
                />
              }
            />
            <Bar
              dataKey="crashedSessions"
              fill="var(--color-crashedSessions)"
              radius={radius}
              maxBarSize={24}
              isAnimationActive={false}
            />
          </BarChart>
        </ChartContainer>
        <p className="text-xs text-base-content/70">
          {zh
            ? "按原生监控开始时间统计已采样会话和去重匿名用户。ANR 仅统计 Android。崩溃可能在下次启动时补报。"
            : "Sampled sessions and distinct anonymous users by monitoring start time. ANRs cover Android only. Crashes may arrive on the next launch."}
        </p>
      </div>
    </section>
  );
}
