import { useState } from "react";
import { donutData, donutShare } from "@/components/charts/donutData";
import { SessionClientMeta } from "@/features/sessions/SessionClientMeta";
import { formatDetailedMetric, type PlotData } from "@/lib/charts/plotData";
import { tr } from "@/i18n/dashboard";

export function TrafficShares({ data, title }: { data: PlotData; title: string }) {
  const { items } = donutData(data);
  const [active, setActive] = useState<string>();
  if (!items.length)
    return <p className="text-sm text-muted-foreground">{tr("当前范围暂无数据")}</p>;
  return (
    <div className="traffic-shares" onMouseLeave={() => setActive(undefined)}>
      <div className="flex h-4 shrink-0 gap-0.5 overflow-hidden rounded-md" aria-hidden="true">
        {items.map((item) => (
          <span
            key={item.id}
            className="min-w-0 basis-0 motion-safe:transition-opacity"
            style={{
              flexGrow: item.share,
              background: item.fill,
              opacity: active && active !== item.id ? 0.35 : 1,
            }}
            onMouseEnter={() => setActive(item.id)}
          />
        ))}
      </div>
      <ul
        aria-label={title}
        className="flex min-h-0 flex-1 flex-col justify-evenly overflow-y-auto"
      >
        {items.map((item) => (
          <li
            className="min-h-8"
            key={item.id}
            onMouseEnter={() => setActive(item.id)}
            data-active={active === item.id || undefined}
          >
            <span className="flex min-w-0 items-center gap-2">
              <i className="size-2 shrink-0 rounded-full" style={{ background: item.fill }} />
              {item.raw &&
              ["device", "country", "browser"].includes(data.distribution?.dimension ?? "") ? (
                <SessionClientMeta
                  browser={data.distribution?.dimension === "browser" ? item.raw : undefined}
                  country={data.distribution?.dimension === "country" ? item.raw : undefined}
                  deviceType={data.distribution?.dimension === "device" ? item.raw : undefined}
                />
              ) : null}
              <span className="truncate" title={item.label}>
                {item.label}
              </span>
            </span>
            <span className="font-medium">
              {formatDetailedMetric(item.value, data.series[0].unit)}
            </span>
            <span className="text-xs text-muted-foreground">{donutShare(item.share)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
