import { useState } from "react";
import { tr } from "@/i18n/realtime";
import { DigitReel } from "@/components/ui/DigitReel";
import { currencyPrefix } from "@/lib/currency";
import type { RealtimeMinuteBucket, RealtimeSummary } from "@/lib/api/realtime";
import { formatMinuteClock } from "../formatters";

const moneyInteger = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const moneyDecimals = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatHeroRevenueDigits(amount: number): string {
  return amount >= 100
    ? moneyInteger.format(Math.round(amount))
    : moneyDecimals.format(amount);
}

/**
 * Bare top-left hero over the map: large Geist DigitReel online counter,
 * breathing status dot, optional 1m error count, and optional 30m revenue reel
 * shown only when the project has revenue events.
 */
export function RealtimeOnlineHero({
  summary,
}: {
  summary: RealtimeSummary | undefined;
}) {
  const hasRevenue = (summary?.revenue ?? 0) > 0;
  const revPrefix = currencyPrefix(summary?.revenueCurrency);

  return (
    <div className="pointer-events-none flex flex-wrap items-end gap-x-6 gap-y-3">
      <div className="flex flex-col gap-1.5">
        <DigitReel
          value={summary?.onlineSessions ?? 0}
          className="text-[52px] font-bold tracking-[-0.04em] text-base-content leading-none"
        />

        <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wider text-base-content/65">
          <span className="inline-grid *:[grid-area:1/1]" aria-hidden="true">
            <span className="status status-success animate-ping" />
            <span className="status status-success" />
          </span>
          <span>{tr("当前在线")}</span>
          {(summary?.recentErrors ?? 0) > 0 ? (
            <>
              <span className="text-base-content/35">·</span>
              <span className="inline-flex items-baseline gap-1 text-error">
                <DigitReel value={summary?.recentErrors ?? 0} className="font-semibold" />
                <span>{tr("错误")}</span>
              </span>
            </>
          ) : null}
        </div>
      </div>

      {hasRevenue ? (
        <>
          <div className="mb-1 h-11 w-px bg-base-content/12 hidden sm:block" aria-hidden="true" />
          <div className="flex flex-col gap-1.5">
            <div className="inline-flex items-start leading-none">
              {revPrefix ? (
                <span className="mr-0.5 mt-[0.22em] text-xl font-medium tracking-normal text-base-content/45">
                  {revPrefix}
                </span>
              ) : null}
              <DigitReel
                value={formatHeroRevenueDigits(summary?.revenue ?? 0)}
                className="text-[44px] font-bold tracking-[-0.04em] text-base-content leading-none"
              />
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-base-content/65">
              <span>{tr("近 30 分钟收入")}</span>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

/**
 * Compact top-right 30-minute activity histogram card (30 1-minute buckets).
 * Header height is locked to 20px with stacked layers and seamless full-column
 * hit targets so hovering across bars never shifts layout or flickers.
 */
export function RealtimeHistogramCard({
  summary,
}: {
  summary: RealtimeSummary | undefined;
}) {
  const [hoveredBucket, setHoveredBucket] = useState<RealtimeMinuteBucket | null>(null);
  const histogram = summary?.histogram ?? [];
  const maxSessions = Math.max(1, ...histogram.map((b) => b.sessions));

  return (
    <div className="pointer-events-auto w-[284px] rounded-box border border-base-300/75 bg-base-100/94 p-3.5 shadow-sm backdrop-blur-md">
      <div className="mb-2.5 grid h-5 items-center *:[grid-area:1/1]">
        <div
          className={`flex h-5 items-center justify-between gap-2 whitespace-nowrap transition-opacity duration-100 ${
            hoveredBucket ? "pointer-events-none opacity-0" : "opacity-100"
          }`}
          aria-hidden={Boolean(hoveredBucket)}
        >
          <span className="text-[11px] font-medium tracking-wider text-base-content/65">
            {tr("近 30 分钟")}
          </span>
          <div className="flex items-baseline gap-1 text-xs leading-none text-base-content/70 tabular-nums">
            <DigitReel
              value={summary?.activeSessions ?? 0}
              className="text-sm font-semibold text-base-content"
            />
            <span>{tr("会话")}</span>
          </div>
        </div>

        <div
          className={`flex h-5 items-center justify-between gap-2 whitespace-nowrap transition-opacity duration-100 ${
            hoveredBucket ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
          aria-hidden={!hoveredBucket}
        >
          <span className="text-[11px] font-medium tracking-wider text-base-content/75 tabular-nums">
            {hoveredBucket ? formatMinuteClock(hoveredBucket.bucket) : ""}
          </span>
          <div className="flex items-baseline gap-1 text-xs leading-none text-base-content/70 tabular-nums">
            <strong className="text-sm font-semibold text-base-content">
              {hoveredBucket?.sessions ?? 0}
            </strong>
            <span>{tr("会话")}</span>
            {(hoveredBucket?.errors ?? 0) > 0 ? (
              <span className="ml-1 text-error">
                · {hoveredBucket?.errors} {tr("错误")}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div
        className="-mx-[1.5px] flex h-11 items-end"
        onPointerLeave={() => setHoveredBucket(null)}
        role="img"
        aria-label={tr("近 30 分钟每分钟活跃趋势")}
      >
        {histogram.map((bucket) => {
          const pct =
            bucket.sessions > 0
              ? Math.max(14, Math.round((bucket.sessions / maxSessions) * 100))
              : 6;
          const hasErrors = bucket.errors > 0;
          const isHovered = hoveredBucket?.bucket === bucket.bucket;
          return (
            <button
              key={bucket.bucket}
              type="button"
              onPointerEnter={() => setHoveredBucket(bucket)}
              onFocus={() => setHoveredBucket(bucket)}
              className="flex h-full flex-1 items-end px-[1.5px] focus-visible:outline-none"
              aria-label={`${formatMinuteClock(bucket.bucket)} ${bucket.sessions}`}
            >
              <span
                style={{ height: `${pct}%` }}
                className={
                  bucket.sessions === 0
                    ? `w-full rounded-t-[2px] transition-colors duration-100 ${
                        isHovered ? "bg-base-content/35" : "bg-base-300/70"
                      }`
                    : hasErrors
                      ? `w-full rounded-t-[2px] transition-colors duration-100 ${
                          isHovered ? "bg-error" : "bg-error/75"
                        }`
                      : `w-full rounded-t-[2px] transition-colors duration-100 ${
                          isHovered ? "bg-success" : "bg-success/80"
                        }`
                }
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
