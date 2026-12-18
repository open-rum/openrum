import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  CaretDown,
  CaretRight,
  DeviceMobile,
  DeviceTablet,
  Monitor,
  Sparkle,
  WarningCircle,
} from "@phosphor-icons/react";
import { tr } from "@/i18n/realtime";
import { currencyPrefix } from "@/lib/currency";
import type { RealtimeFeedItem } from "@/lib/api/realtime";
import {
  countryCodeToFlag,
  formatCompactAge,
  formatCountryName,
  realtimeSessionLinkSearch,
} from "../formatters";
import { useRelativeNow } from "../useLiveFeed";

const VISIBLE_PILLS = 12;

interface RealtimeFeedPanelProps {
  projectId: string;
  items: RealtimeFeedItem[];
  revenueCurrency?: string;
  onHoverChange: (hovering: boolean) => void;
}

function DeviceGlyph({ deviceType }: { deviceType?: string }) {
  const kind = (deviceType || "").toLowerCase();
  if (kind === "mobile" || kind === "phone") {
    return <DeviceMobile className="size-3.5 shrink-0 text-base-content/55" aria-hidden="true" />;
  }
  if (kind === "tablet") {
    return <DeviceTablet className="size-3.5 shrink-0 text-base-content/55" aria-hidden="true" />;
  }
  return <Monitor className="size-3.5 shrink-0 text-base-content/55" aria-hidden="true" />;
}

function formatPillPath(item: RealtimeFeedItem): string {
  if (item.eventType === "error") {
    return item.errorType || item.route || "/error";
  }
  if (item.eventType === "custom") {
    return item.customName || item.route || "/";
  }
  return item.route || item.pageUrl || "/";
}

/**
 * Compact single-line pill stream floating beneath the top-left online counter:
 * [Flag] [City/Country] [/path] [error/purchase/custom badge] [Device icon] [now / 1m].
 * New arrivals pop in with a subtle spring & glow; bottom items fade softly into the map.
 */
export function RealtimeFeedPanel({
  projectId,
  items,
  revenueCurrency,
  onHoverChange,
}: RealtimeFeedPanelProps) {
  const [open, setOpen] = useState(true);
  const nowMs = useRelativeNow(4000);
  const visible = items.slice(0, VISIBLE_PILLS);

  return (
    <aside
      className="pointer-events-none flex min-h-0 w-[min(324px,calc(100vw-3rem))] flex-1 flex-col gap-2"
      aria-label={tr("实时事件")}
    >
      <div className="pointer-events-auto flex items-center">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wider text-base-content/65 transition-colors hover:text-base-content"
        >
          <span>{tr("实时事件")}</span>
          {open ? <CaretDown className="size-3" /> : <CaretRight className="size-3" />}
        </button>
      </div>

      {open && visible.length > 0 ? (
        <div
          className="realtime-feed-stack pointer-events-auto flex flex-col gap-1.5 overflow-hidden pb-10"
          onPointerEnter={() => onHoverChange(true)}
          onPointerLeave={() => onHoverChange(false)}
        >
          {visible.map((item) => {
            const isError = item.eventType === "error";
            const isCustom = item.eventType === "custom";
            const place = item.city?.trim() || formatCountryName(item.country);
            const pathText = formatPillPath(item);

            return (
              <Link
                key={item.id}
                to="/projects/$projectId/sessions/$sessionId"
                params={{ projectId, sessionId: item.sessionId }}
                search={realtimeSessionLinkSearch(item.timestamp)}
                className={`${
                  isError ? "realtime-feed-item--error" : "realtime-feed-item"
                } flex h-8 items-center gap-2 rounded-field border border-base-300/65 bg-base-100/90 px-2.5 text-xs shadow-xs backdrop-blur-md transition-colors hover:border-success/50 hover:bg-base-100`}
              >
                <span className="shrink-0 text-sm leading-none" aria-hidden="true">
                  {countryCodeToFlag(item.country)}
                </span>

                <span className="shrink-0 font-medium text-base-content max-w-[104px] truncate">
                  {place}
                </span>

                <span
                  className={`min-w-0 flex-1 truncate ${
                    isError ? "text-error" : "text-base-content/55"
                  }`}
                >
                  {pathText}
                </span>

                {isError ? (
                  <WarningCircle
                    weight="fill"
                    className="size-3.5 shrink-0 text-error"
                    aria-hidden="true"
                  />
                ) : item.amount && item.amount > 0 ? (
                  <span className="shrink-0 text-[11px] font-semibold tabular-nums text-success">
                    +{currencyPrefix(revenueCurrency)}
                    {item.amount >= 100 ? Math.round(item.amount) : item.amount.toFixed(0)}
                  </span>
                ) : isCustom ? (
                  <Sparkle
                    weight="fill"
                    className="size-3 shrink-0 text-success/80"
                    aria-hidden="true"
                  />
                ) : null}

                <DeviceGlyph deviceType={item.deviceType} />

                <span className="w-7 shrink-0 text-right text-[11px] tabular-nums text-base-content/55">
                  {formatCompactAge(item.timestamp, nowMs)}
                </span>
              </Link>
            );
          })}
        </div>
      ) : null}
    </aside>
  );
}
