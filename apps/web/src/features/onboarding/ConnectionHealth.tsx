import { tr } from "@/i18n/onboarding";
import { CircleCheckIcon, ClockIcon, TriangleAlertIcon } from "lucide-react";
import { formatLocale } from "@/i18n";
import type { ConnectionStatus } from "@/lib/api/client";
import { rejectGuidance } from "./guidance";

export function ConnectionHealth({ status }: { status: ConnectionStatus }) {
  const rejectedAt = status.lastRejectAt ? Date.parse(status.lastRejectAt) : null;
  const receivedAt = status.lastEventReceivedAt ? Date.parse(status.lastEventReceivedAt) : null;
  // An accepted event after a refusal is evidence of later success, not proof that
  // every producer is healthy. Keep both observations visible instead of a red/green verdict.
  const receivedAfterReject = rejectedAt !== null && receivedAt !== null && receivedAt > rejectedAt;
  const guidance = status.lastRejectReason ? rejectGuidance[status.lastRejectReason] : undefined;
  return (
    <section className="card card-border bg-base-100" aria-labelledby="connection-health-title">
      <div className="card-body gap-3 py-4">
        <h2 className="sr-only" id="connection-health-title">
          {tr("最近采集状态")}
        </h2>
        <dl className="grid grid-cols-2 gap-3 text-sm xl:grid-cols-4">
          <Observation label={tr("最近 SDK 请求")} value={status.lastSdkSeenAt} />
          <Observation label={tr("最近成功接收")} value={status.lastEventReceivedAt} />
          <Observation label={tr("最近数据可查询")} value={status.lastEventQueryableAt} />
          <div>
            <dt className="text-base-content/70">{tr("最近拒收")}</dt>
            <dd className="mt-1 flex items-center gap-2 font-medium">
              {status.lastRejectReason ? (
                <>
                  <TriangleAlertIcon className="size-4 text-warning" />
                  {status.lastRejectAt ? formatTime(status.lastRejectAt) : tr("时间未知")}
                </>
              ) : (
                <>
                  <CircleCheckIcon className="size-4 text-success" />
                  {tr("暂无拒收记录")}
                </>
              )}
            </dd>
          </div>
        </dl>
        {status.lastMobile && (
          <div className="border-t border-base-300 pt-3">
            <h3 className="mb-2 text-sm font-semibold">{tr("最近接收的应用数据")}</h3>
            <dl className="grid grid-cols-2 gap-3 text-sm xl:grid-cols-4">
              {[
                [
                  tr("设备"),
                  [status.lastMobile.os, status.lastMobile.osVersion, status.lastMobile.model]
                    .filter(Boolean)
                    .join(" · "),
                ],
                [
                  tr("应用版本"),
                  [status.lastMobile.release, status.lastMobile.dist].filter(Boolean).join(" · "),
                ],
                [tr("环境"), status.lastMobile.environment],
                [tr("SDK 版本"), status.lastMobile.sdkVersion],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-base-content/70">{label}</dt>
                  <dd className="mt-1 font-medium break-all">{value || "—"}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        {status.lastRejectReason ? (
          <div
            role="status"
            className={`alert alert-soft ${receivedAfterReject ? "alert-info" : "alert-warning"}`}
          >
            <div>
              <p className="font-medium">
                {receivedAfterReject
                  ? tr("历史拒收记录 · 此后已成功接收事件")
                  : tr("最近检测到事件拒收")}
              </p>
              <p className="mt-1">
                {guidance?.title ?? tr("部分上报请求被拒收")} ·{" "}
                {status.lastRejectAt ? formatTime(status.lastRejectAt) : tr("时间未知")}
              </p>
              <p className="mt-1">
                {guidance?.action ?? tr("请检查 SDK 配置与事件内容后刷新状态。")}
              </p>
              <p className="mt-1">{tr("拒收记录不代表全部事件失败。")}</p>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function Observation({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-base-content/70">{label}</dt>
      <dd className="mt-1 flex items-center gap-2 font-medium tabular-nums">
        {value ? (
          <CircleCheckIcon className="size-4 text-success" />
        ) : (
          <ClockIcon className="size-4 text-base-content/50" />
        )}
        {value ? (
          <time dateTime={value} title={new Date(value).toLocaleString(formatLocale)}>
            {formatTime(value)}
          </time>
        ) : (
          tr("尚未观测到")
        )}
      </dd>
    </div>
  );
}
function formatTime(value: string) {
  return new Intl.DateTimeFormat(formatLocale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(value));
}
