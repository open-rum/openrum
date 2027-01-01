import { useQuery } from "@tanstack/react-query";
import { locale } from "@/i18n";
import {
  formatMobileVital,
  getMobilePerformance,
  mobileMetricValue,
  type MobileVitalKey,
} from "@/lib/api/mobilePerformance";
import type { OverviewFilters } from "@/lib/filters/schema";
import type { SDKPlatform } from "@/lib/api/projects";
import { WeChatExperience } from "@/features/performance/WeChatExperience";
import { NativeHealth } from "./NativeHealth";

const zh = locale === "zh";
function MobileSummary({ filters, rn }: { filters: OverviewFilters; rn: boolean }) {
  const query = useQuery({
    queryKey: ["mobile-experience", filters],
    queryFn: ({ signal }) => getMobilePerformance({ ...filters, view: "comparison" }, signal),
  });
  if (query.isPending) return <div className="skeleton h-24" aria-busy="true" />;
  if (query.isError)
    return (
      <p role="status" className="text-sm text-base-content/70">
        {zh ? "移动性能数据暂不可用。" : "Mobile performance data is unavailable."}
      </p>
    );
  const metrics: [MobileVitalKey, string][] = [
    ["ttid", rn ? (zh ? "首个 JS 帧" : "First JS frame") : "TTID"],
    ["ttfd", "TTFD"],
    ["slowFrameRate", rn ? (zh ? "JS 慢帧率" : "Slow JS frames") : zh ? "慢帧率" : "Slow frames"],
  ];
  if (!filters.route)
    metrics.unshift([
      "appStartCold",
      rn ? (zh ? "JS 启动" : "JS startup") : zh ? "冷启动" : "Cold start",
    ]);
  return (
    <dl
      className={`card card-border grid grid-cols-2 gap-4 bg-base-100 p-4 ${filters.route ? "md:grid-cols-3" : "md:grid-cols-4"}`}
    >
      {metrics.map(([key, label]) => (
        <div key={key}>
          <dt className="text-sm text-base-content/70">{label} P75</dt>
          <dd className="text-xl font-semibold tabular-nums">
            {formatMobileVital(
              key === "slowFrameRate" ? "%" : "ms",
              mobileMetricValue(query.data.summary[key], "p75"),
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function MobileExperience({
  filters,
  platform,
}: {
  filters: OverviewFilters;
  platform: SDKPlatform;
}) {
  if (platform === "wechat-miniprogram") return <WeChatExperience filters={filters} />;
  return (
    <>
      <MobileSummary filters={filters} rn={platform === "react-native"} />
      {platform === "react-native" && !filters.route && <NativeHealth filters={filters} />}
    </>
  );
}
