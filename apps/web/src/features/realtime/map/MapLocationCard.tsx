import { Link } from "@tanstack/react-router";
import { X } from "@phosphor-icons/react";
import { tr } from "@/i18n/realtime";
import type { RealtimeGeoPoint, RealtimeLocationDetail } from "@/lib/api/realtime";
import {
  describeFeedEvent,
  formatLocationTitle,
  formatRelativeSeconds,
  realtimeSessionLinkSearch,
} from "../formatters";
import { useRelativeNow } from "../useLiveFeed";

interface MapLocationCardProps {
  projectId: string;
  point: RealtimeGeoPoint;
  detail: RealtimeLocationDetail | undefined;
  loading: boolean;
  anchorX: number;
  anchorY: number;
  containerWidth: number;
  containerHeight: number;
  onClose: () => void;
}

const CARD_WIDTH = 340;
const CARD_ESTIMATED_HEIGHT = 360;
const INSET = 16;

export function MapLocationCard({
  projectId,
  point,
  detail,
  loading,
  anchorX,
  anchorY,
  containerWidth,
  containerHeight,
  onClose,
}: MapLocationCardProps) {
  const nowMs = useRelativeNow(5000);

  // Position cleanly near the clicked dot while staying strictly inside the viewport.
  const maxLeft = Math.max(INSET, containerWidth - CARD_WIDTH - INSET);
  const preferRight = anchorX + 20 + CARD_WIDTH + INSET <= containerWidth;
  const rawLeft = preferRight ? anchorX + 18 : anchorX - CARD_WIDTH - 18;
  const left = Math.min(maxLeft, Math.max(INSET, rawLeft));

  const maxTop = Math.max(INSET, containerHeight - CARD_ESTIMATED_HEIGHT - INSET);
  const top = Math.min(maxTop, Math.max(INSET, anchorY - 48));

  const title = formatLocationTitle(point.country, point.approximate ? undefined : point.city);

  return (
    <div
      style={{ left, top, width: Math.min(CARD_WIDTH, Math.max(260, containerWidth - INSET * 2)) }}
      className="card card-border pointer-events-auto absolute z-30 max-h-[min(420px,calc(100%-32px))] overflow-hidden bg-base-100/95 shadow-lg backdrop-blur-md"
      role="dialog"
      aria-label={title}
    >
      <div className="flex items-start justify-between gap-2 border-b border-base-300/75 px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-semibold text-base-content">{title}</h2>
            {point.approximate ? (
              <span className="badge badge-outline badge-xs shrink-0">{tr("按国家估算")}</span>
            ) : null}
          </div>
          <div className="mt-1 flex items-center gap-3 text-xs text-base-content/70 tabular-nums">
            <span>
              {tr("在线")}:{" "}
              <strong className="text-base-content">
                {detail?.onlineSessions ?? point.sessions}
              </strong>
            </span>
            <span>
              {tr("30 分钟会话")}:{" "}
              <strong className="text-base-content">
                {detail?.activeSessions ?? point.sessions}
              </strong>
            </span>
            {(detail?.recentErrors ?? point.recentErrors) > 0 ? (
              <span className="badge badge-soft badge-error badge-xs">
                {detail?.recentErrors ?? point.recentErrors} {tr("错误")}
              </span>
            ) : null}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="btn btn-ghost btn-xs btn-square text-base-content/70"
          aria-label={tr("关闭地区详情")}
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 text-xs">
        {loading && !detail ? (
          <div className="flex flex-col gap-2">
            <div className="skeleton h-6 w-full" />
            <div className="skeleton h-6 w-4/5" />
            <div className="skeleton h-12 w-full" />
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {detail && detail.topPages.length > 0 ? (
              <div>
                <h3 className="mb-1.5 text-[11px] font-medium text-base-content/65">
                  {tr("活跃页面")}
                </h3>
                <ul className="flex flex-col gap-1">
                  {detail.topPages.slice(0, 4).map((page) => (
                    <li
                      key={page.label}
                      className="flex items-center justify-between gap-2 rounded-field bg-base-200/60 px-2 py-1"
                    >
                      <span className="truncate text-base-content">{page.label}</span>
                      <span className="shrink-0 tabular-nums text-base-content/70">
                        {page.sessions}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {detail && detail.recentEvents.length > 0 ? (
              <div>
                <h3 className="mb-1.5 text-[11px] font-medium text-base-content/65">
                  {tr("最近事件")}
                </h3>
                <ul className="divide-y divide-base-300/50 rounded-field border border-base-300/60">
                  {detail.recentEvents.slice(0, 5).map((item) => {
                    const desc = describeFeedEvent(item);
                    return (
                      <li key={item.id}>
                        <Link
                          to="/projects/$projectId/sessions/$sessionId"
                          params={{ projectId, sessionId: item.sessionId }}
                          search={realtimeSessionLinkSearch(item.timestamp)}
                          className="flex items-center justify-between gap-2 px-2 py-1.5 hover:bg-base-200/70"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className={desc.badgeClass}>{desc.typeLabel}</span>
                            <span className="truncate text-base-content">{desc.title}</span>
                          </div>
                          <span className="shrink-0 text-[11px] tabular-nums text-base-content/60">
                            {formatRelativeSeconds(item.timestamp, nowMs)}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
