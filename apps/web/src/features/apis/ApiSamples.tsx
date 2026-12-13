import { tr } from "@/i18n/network";
import { formatLocale } from "@/i18n";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CopyIcon, SearchIcon } from "lucide-react";
import { toast } from "sonner";
import { AsyncError } from "@/components/ui/AsyncState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { countryLabel } from "@/features/filters/dimensionLabels";
import {
  formatAPIBytes,
  getAPISamples,
  type APIFilters,
  type APISample,
  type APISampleKind,
  formatAPIDuration,
  type APISummary,
} from "@/lib/api/apis";
import { sessionEventHref } from "@/lib/api/sessions";
import {
  durationPosition,
  failureLabel,
  formatStamp,
  loadState,
  personOf,
  shortId,
  statusText,
  versioned,
} from "./sampleFormat";
import { SampleExtras } from "./SampleExtras";
import { writeClipboardText } from "@/lib/clipboard";

/** Waits for typing to pause, so a user ID is searched once rather than once per keystroke. */
function useSettled(value: string, delay = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/**
 * Every recorded request of one endpoint: a list to scan on the left and everything known
 * about the selected one on the right. The search matches the start of either user ID, the
 * SDK's anonymous one or the signed-in one the application set.
 */
export function ApiSamples({
  filters,
  endpoint,
  projectId,
}: {
  filters: APIFilters;
  endpoint: Pick<APISummary, "p50" | "p75" | "p95">;
  projectId: string;
}) {
  const [mode, setMode] = useState<APISampleKind>("recent");
  const kind = mode === "slow" && endpoint.p95 === null ? "recent" : mode;
  const threshold = kind === "slow" ? endpoint.p95 : undefined;
  const [typed, setTyped] = useState("");
  const user = useSettled(typed.trim());
  const [selectedId, setSelectedId] = useState<string>();
  const query = useQuery({
    queryKey: [
      "api-samples",
      filters.projectId,
      filters.from.toISOString(),
      filters.to.toISOString(),
      filters.environment,
      filters.release,
      filters.route,
      filters.method,
      filters.url,
      filters.q,
      filters.methods,
      filters.search,
      user,
      kind,
      threshold,
    ],
    queryFn: ({ signal }) => getAPISamples(filters, user, signal, kind, threshold),
  });
  const samples = query.data?.samples ?? [];
  // The first request is open until one is picked, and again when the picked one is gone.
  const selected = samples.find((sample) => sample.eventId === selectedId) ?? samples[0];

  return (
    <div className="api-samples">
      <div className="api-samples__list">
        <div
          role="group"
          aria-label={tr("筛选请求样本")}
          className="tabs tabs-box tabs-xs w-full flex-nowrap"
        >
          {(
            [
              ["recent", tr("最新请求")],
              ["failed", tr("失败请求")],
              ["slow", tr("慢请求")],
              ["4xx", "4xx"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={kind === key}
              className={
                kind === key
                  ? "tab tab-active flex-1 whitespace-nowrap"
                  : "tab flex-1 whitespace-nowrap"
              }
              disabled={key === "slow" && endpoint.p95 === null}
              onClick={() => {
                setMode(key);
                setSelectedId(undefined);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {kind === "slow" ? (
          <p className="api-samples__note">
            P95 · {tr("超过 {0} 的请求", formatAPIDuration(endpoint.p95))}
          </p>
        ) : null}
        <label className="api-samples__search">
          <SearchIcon aria-hidden="true" />
          <Input
            type="search"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            placeholder={tr("搜索用户 ID（匿名或业务）")}
            aria-label={tr("按用户 ID 搜索请求")}
            maxLength={128}
          />
        </label>
        {query.isLoading ? <Skeleton className="h-64" /> : null}
        {query.error ? (
          <AsyncError
            error={query.error}
            title={tr("请求列表加载失败")}
            remediation={tr("缩短时间范围后重试。")}
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {query.data && !samples.length ? (
          <EmptyState
            title={
              user
                ? tr("没有匹配的请求")
                : kind === "recent"
                  ? tr("当前范围没有请求")
                  : tr("当前筛选下没有请求")
            }
            description={
              user
                ? tr("只匹配用户 ID 的开头。换一个更短的开头，或去掉搜索再试。")
                : tr("放宽时间范围，或确认这个 endpoint 仍在上报。")
            }
          />
        ) : null}
        {samples.length ? (
          <ul
            className="api-samples__items"
            key={JSON.stringify([kind, user])}
            aria-label={tr("请求列表")}
            data-fetching={query.isFetching || undefined}
          >
            {samples.map((sample) => (
              <li key={sample.eventId}>
                <SampleRow
                  sample={sample}
                  slow={endpoint.p95 !== null && sample.durationMs > endpoint.p95}
                  selected={sample.eventId === selected?.eventId}
                  onSelect={() => setSelectedId(sample.eventId)}
                />
              </li>
            ))}
          </ul>
        ) : null}
        {query.data?.truncated ? (
          <p className="api-samples__note">
            {tr("只显示最新的 ")}
            {samples.length}
            {tr(" 条。用用户 ID 缩小范围。")}
          </p>
        ) : null}
      </div>
      <div className="api-samples__detail">
        {query.isLoading ? (
          <Skeleton className="h-64" />
        ) : selected ? (
          <SampleDetail sample={selected} endpoint={endpoint} projectId={projectId} />
        ) : (
          <p className="api-samples__note">{tr("选择左侧的一条请求，查看它的全部信息。")}</p>
        )}
      </div>
    </div>
  );
}

function SampleRow({
  sample,
  selected,
  slow,
  onSelect,
}: {
  sample: APISample;
  selected: boolean;
  slow: boolean;
  onSelect: () => void;
}) {
  const state = loadState(sample);
  const person = personOf(sample);
  return (
    <button
      type="button"
      className="api-sample-row"
      aria-current={selected || undefined}
      onClick={onSelect}
    >
      <span className="api-sample-row__time">{formatStamp(sample.timestamp, true)}</span>
      <Badge
        variant={
          state.tone === "danger" ? "destructive" : state.tone === "warning" ? "warning" : "outline"
        }
      >
        {sample.failure === "network" ? tr("网络错误") : statusText(sample)}
      </Badge>
      <span className="api-sample-row__user" title={person || undefined}>
        {person ? shortId(person, 14) : ""}
      </span>
      <span
        className="api-sample-row__duration"
        data-slow={slow || undefined}
        title={slow ? tr("慢于 P95") : undefined}
      >
        {slow ? <span aria-label={tr("慢于 P95")}>↑ </span> : null}
        {Math.round(sample.durationMs)} ms
      </span>
    </button>
  );
}

function SampleDetail({
  sample,
  endpoint,
  projectId,
}: {
  sample: APISample;
  endpoint: Pick<APISummary, "p50" | "p75" | "p95">;
  projectId: string;
}) {
  const state = loadState(sample);
  const badge = toneVariant(state.tone);
  // The status, size and load state are in the summary above; only a failure adds something here.
  const errorText =
    failureLabel(sample.failure) ?? (sample.status >= 400 ? `HTTP ${sample.status}` : undefined);
  return (
    <div className="api-sample-detail">
      <header className="api-sample-summary">
        <p className="api-sample-summary__url">
          <Badge variant="outline">{sample.method}</Badge>
          <code>{sample.url}</code>
        </p>
        <ul aria-label={tr("请求概览")}>
          <li>
            <Badge variant={badge}>
              {sample.failure === "network" ? tr("网络错误") : statusText(sample)}
            </Badge>
            <span>{state.label}</span>
          </li>
          <li>{Math.round(sample.durationMs).toLocaleString(formatLocale)} ms</li>
          <li>{sample.transferSize ? formatAPIBytes(sample.transferSize) : tr("无大小信息")}</li>
          <li>{formatStamp(sample.timestamp)}</li>
        </ul>
      </header>

      <section className="api-sample-card" aria-labelledby="sample-timing">
        <h3 id="sample-timing">{tr("耗时")}</h3>
        <DurationScale durationMs={sample.durationMs} endpoint={endpoint} />
      </section>
      <SampleExtras sample={sample} projectId={projectId} />
      <section className="api-sample-card" aria-labelledby="sample-basics">
        <h3 id="sample-basics">{tr("基础信息")}</h3>
        <FactGroup title={tr("请求")}>
          <Fact label={tr("页面名称")} half>
            <code>{sample.route || sample.pageUrl || "—"}</code>
          </Fact>
          {errorText ? (
            <Fact label={tr("错误信息")} half>
              {errorText}
            </Fact>
          ) : null}
        </FactGroup>
        <FactGroup title={tr("用户与会话")}>
          <Fact label={tr("访问用户标识（匿名）")} half>
            <Copyable value={sample.anonymousUserId} label={tr("复制匿名用户 ID")} />
          </Fact>
          <Fact label={tr("业务用户标识")} half>
            <Copyable value={sample.userId} label={tr("复制业务用户 ID")} />
          </Fact>
          <Fact label={tr("会话 ID")} half>
            <Copyable value={sample.sessionId} label={tr("复制会话 ID")} />
            <a
              className="api-sample-link"
              href={sessionEventHref(projectId, sample.sessionId, sample.timestamp, sample.eventId)}
            >
              {tr("查看会话")}
            </a>
          </Fact>
          {sample.traceId ? (
            <Fact label="Trace ID" half>
              <Copyable value={sample.traceId} label={tr("复制 Trace ID")} />
            </Fact>
          ) : null}
        </FactGroup>
        <FactGroup title={tr("设备与环境")}>
          <Fact label={tr("设备类型")}>{sample.deviceType || "—"}</Fact>
          <Fact label={tr("操作系统")}>{versioned(sample.os, sample.osVersion) ?? "—"}</Fact>
          <Fact label={tr("浏览器")}>
            {versioned(sample.browser, sample.browserVersion) ?? "—"}
          </Fact>
          <Fact label={tr("国家 / 地区")}>
            {sample.country ? countryLabel(sample.country) : "—"}
          </Fact>
          <Fact label={tr("环境类型")}>{sample.environment || "—"}</Fact>
          <Fact label={tr("版本")}>{sample.release || "—"}</Fact>
        </FactGroup>
      </section>
    </div>
  );
}

function toneVariant(tone: "ok" | "warning" | "danger") {
  return tone === "danger" ? "destructive" : tone === "warning" ? "warning" : "outline";
}

/** A titled block of facts; the title is left out for a block that stands alone. */
function FactGroup({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="api-sample-group">
      {title ? <h4>{title}</h4> : null}
      <dl className="api-sample-facts">{children}</dl>
    </div>
  );
}

/** Three facts to a row; `half` gives a fact half a row, `wide` a whole one. */
function Fact({
  label,
  half = false,
  wide = false,
  children,
}: {
  label: string;
  half?: boolean;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div data-half={half || undefined} data-wide={wide || undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** An ID that is mostly copied: the whole value, one click to copy, a dash when absent. */
function Copyable({ value, label }: { value: string | undefined; label: string }) {
  if (!value) return <>—</>;
  return (
    <span className="api-sample-copy">
      <code>{value}</code>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={label}
        onClick={async () => {
          try {
            await writeClipboardText(value);
            toast.success(tr("已复制"));
          } catch {
            toast.error(tr("复制失败，请手动选择文本"));
          }
        }}
      >
        <CopyIcon />
      </Button>
    </span>
  );
}

/**
 * This request's time against the endpoint's P50, P75 and P95, on one scale. The browser
 * reports one total, so DNS, connection, TLS and transfer cannot be split out; this says
 * where the total sits instead.
 */
function DurationScale({
  durationMs,
  endpoint,
}: {
  durationMs: number;
  endpoint: Pick<APISummary, "p50" | "p75" | "p95">;
}) {
  const position = durationPosition(durationMs, endpoint);
  return (
    <div className="api-duration">
      <p className="api-duration__total">
        <strong>{Math.round(durationMs).toLocaleString(formatLocale)} ms</strong>
        {position?.slowerThanP95 ? (
          <Badge variant="warning">{tr("慢于该 endpoint 的 P95")}</Badge>
        ) : null}
      </p>
      {position ? (
        <div>
          <div
            className="api-duration__scale"
            role="img"
            aria-label={tr("本次请求耗时与 P50、P75、P95 的对比")}
          >
            <i
              style={{ width: `${position.request}%` }}
              data-slow={position.slowerThanP95 || undefined}
            />
            {(
              [
                ["P50", position.p50, endpoint.p50],
                ["P75", position.p75, endpoint.p75],
                ["P95", position.p95, endpoint.p95],
              ] as const
            ).map(([name, left, value]) =>
              left === undefined || value === null ? null : (
                <span
                  key={name}
                  style={{ left: left + "%" }}
                  title={name + " " + formatAPIDuration(value)}
                />
              ),
            )}
          </div>
          <div className="mt-2 flex flex-wrap justify-between gap-1 text-xs tabular-nums text-base-content/70">
            {(["p50", "p75", "p95"] as const).map((key) => (
              <span key={key}>
                {key.toUpperCase()} {formatAPIDuration(endpoint[key])}
              </span>
            ))}
          </div>
        </div>
      ) : null}
      <p className="api-samples__note">
        {tr("浏览器只上报一个总耗时，阶段耗时（DNS、TCP、SSL、请求响应、内容传输）暂时拆不出来。")}
      </p>
    </div>
  );
}
