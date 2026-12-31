import { priorMemoryWarnings } from "./nativeDiagnosis";
import { useEffect, useRef, useState } from "react";
import { tr } from "@/i18n/issues";
import { locale, formatLocale } from "@/i18n";
import { useQuery } from "@tanstack/react-query";
import { CopyIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { BehaviorTimeline } from "@/features/events/BehaviorTimeline";
import { getSessionTimeline, type EventDetail, type SessionTimeline } from "@/lib/api/issues";
import { formatRelativeOffset } from "./eventFacts";
import { writeClipboardText } from "@/lib/clipboard";

/** The session around the error: 15 minutes before to 5 minutes after. */
function timelineWindow(event: EventDetail) {
  const anchor = new Date(event.timestamp).getTime();
  return { from: new Date(anchor - 15 * 60 * 1000), to: new Date(anchor + 5 * 60 * 1000) };
}

export function EventBreadcrumbs({ event, native }: { event: EventDetail; native?: boolean }) {
  const placeholder = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (ready || !placeholder.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          setReady(true);
        }
      },
      { rootMargin: "96px 0px" },
    );
    observer.observe(placeholder.current);
    return () => observer.disconnect();
  }, [ready]);
  const { from, to } = timelineWindow(event);
  const timeline = useQuery({
    queryKey: ["session-timeline", event.projectId, event.sessionId, from, to],
    queryFn: ({ signal }) => getSessionTimeline(event.projectId, event.sessionId, from, to, signal),
    enabled: ready,
  });
  if (!ready) return <div className="h-12" ref={placeholder} aria-hidden="true" />;
  if (timeline.isLoading) return <p className="issue-empty-copy">{tr("正在加载会话时间线…")}</p>;
  // Performance vitals (Web Vitals / Mobile Vitals) describe page or frame performance, not what
  // led to the error; the Session page keeps the complete timeline.
  const all =
    timeline.data?.events.filter(
      (item) => item.kind !== "web_vital" && (item.kind as string) !== "mobile_vital",
    ) ?? [];
  // A synthetic error alone must not displace the breadcrumbs attached to the event.
  const sessionTimeline = !all.length && event.breadcrumbs.length ? undefined : timeline.data;
  const errorIndex = all.findIndex((item) => item.eventId === event.eventId);
  const before =
    errorIndex >= 0
      ? all.slice(0, errorIndex)
      : all.filter((item) => item.timestamp < event.timestamp);
  const after =
    errorIndex >= 0
      ? all.slice(errorIndex + 1)
      : all.filter((item) => item.timestamp >= event.timestamp);
  const errorItem = all[errorIndex] ?? errorMoment(event);
  // Short sessions (≤ 10 events) show the complete sequence inline, including any events right
  // after the error; longer sessions focus the preview on the error and what led up to it.
  const fullEvents = errorIndex >= 0 ? all : [...before, errorItem, ...after];
  const fullTimeline = sessionTimeline && { ...sessionTimeline, events: fullEvents };
  const truncatedPreview = fullEvents.length > TIMELINE_PREVIEW;
  const shown = sessionTimeline && {
    ...sessionTimeline,
    events: truncatedPreview ? [...before.slice(-(TIMELINE_PREVIEW - 1)), errorItem] : fullEvents,
  };
  const timelineProps = {
    currentIssueFingerprint: event.fingerprint,
    breadcrumbs: event.breadcrumbs,
    errorTimestamp: event.timestamp,
    projectId: event.projectId,
    from: from.toISOString(),
    to: to.toISOString(),
  };
  return (
    <>
      {native && timeline.data && (
        <p className="text-sm text-base-content/70">
          {locale === "zh"
            ? "故障前 15 分钟内记录的内存警告次数"
            : "Memory warnings recorded in the 15 minutes before failure"}{" "}
          · {priorMemoryWarnings(before, event.timestamp)}
        </p>
      )}
      {timeline.error ? (
        <p className="timeline-limit-note">{tr("完整会话暂不可用，以下为错误随附的前序行为。")}</p>
      ) : null}
      {truncatedPreview ? (
        <Drawer direction="right">
          {/* The preview fades out above the way to the rest. */}
          <div className="timeline-preview" data-truncated>
            <BehaviorTimeline
              {...timelineProps}
              sessionTimeline={shown}
              anchorEventId={event.eventId}
              newestFirst
              scrollToAnchor={false}
            />
          </div>
          <DrawerTrigger asChild>
            <Button variant="outline" size="sm" className="timeline-show-all">
              {tr("查看完整时间线（共 ")}
              {fullEvents.length}
              {tr(" 条）")}
            </Button>
          </DrawerTrigger>
          <DrawerContent className="timeline-drawer">
            <DrawerHeader className="timeline-drawer__header">
              <div>
                <DrawerTitle>{tr("行为时间线")}</DrawerTitle>
                <DrawerDescription>
                  {tr("错误前 15 分钟到后 5 分钟，同一会话中的页面、操作、请求与错误。")}
                </DrawerDescription>
              </div>
              <DrawerClose asChild>
                <Button size="icon" variant="ghost" aria-label={tr("关闭时间线")}>
                  <XIcon />
                </Button>
              </DrawerClose>
            </DrawerHeader>
            <div className="timeline-drawer__body">
              <BehaviorTimeline
                {...timelineProps}
                sessionTimeline={fullTimeline}
                anchorEventId={event.eventId}
                newestFirst
              />
            </div>
          </DrawerContent>
        </Drawer>
      ) : (
        <BehaviorTimeline
          {...timelineProps}
          sessionTimeline={shown}
          anchorEventId={event.eventId}
          newestFirst
          scrollToAnchor={false}
        />
      )}
    </>
  );
}

const TIMELINE_PREVIEW = 10;

/** This error as a timeline moment, for when the session timeline does not reach it. */
function errorMoment(event: EventDetail): SessionTimeline["events"][number] {
  return {
    eventId: event.eventId,
    timestamp: event.timestamp,
    kind: "error",
    title: event.errorType,
    route: event.route,
    pageUrl: event.pageUrl,
    errorType: event.errorType,
    errorMessage: event.errorMessage,
    fingerprint: event.fingerprint,
    handled: event.handled,
    repeatCount: event.repeatCount,
    attributes: {},
  };
}

function apiStatusBadgeClass(status: number, failure?: string) {
  if (failure || status === 0 || status >= 500) return "badge badge-soft badge-error badge-sm";
  if (status >= 400) return "badge badge-soft badge-warning badge-sm";
  if (status >= 200 && status < 300) return "badge badge-soft badge-success badge-sm";
  return "badge badge-ghost badge-sm";
}

function copyText(text: string, label: string) {
  void writeClipboardText(text)
    .then(() => toast.success(tr("{0}已复制", label)))
    .catch(() => toast.error(tr("复制失败，请手动复制")));
}

export function EventRelatedApis({ event }: { event: EventDetail }) {
  if (!event.relatedApis.length)
    return <p className="issue-empty-copy">{tr("错误前后 5 分钟内没有相关 API 请求。")}</p>;
  return (
    <div className="related-apis" role="list" aria-label={tr("相关 API 请求")}>
      {event.relatedApis.map((api) => {
        const offset = formatRelativeOffset(api.timestamp, event.timestamp);
        const failed = Boolean(api.failure || api.status === 0 || api.status >= 400);
        return (
          <div key={api.eventId} role="listitem" data-failed={failed || undefined}>
            <span className="badge badge-outline badge-sm font-mono">{api.method}</span>
            <code title={api.url}>{api.url}</code>
            {offset ? <span className="related-apis__offset">{offset}</span> : <span />}
            <span className={apiStatusBadgeClass(api.status, api.failure)}>
              {api.failure || api.status || tr("网络错误")}
            </span>
            <strong>{Math.round(api.durationMs).toLocaleString(formatLocale)} ms</strong>
            <button
              type="button"
              className="btn btn-ghost btn-xs btn-square related-apis__copy"
              title={tr("复制请求 URL")}
              aria-label={tr("复制请求 URL：{0}", api.url)}
              onClick={() => copyText(api.url, tr("请求 URL"))}
            >
              <CopyIcon className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function FactGrid({ facts, label }: { facts: [string, string][]; label: string }) {
  return (
    <dl className="event-facts" aria-label={label}>
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt>
            <span>{name}</span>
            <button
              type="button"
              className="event-facts__copy"
              title={tr("复制{0}", name)}
              aria-label={tr("复制{0}", name)}
              onClick={() => copyText(value, name)}
            >
              <CopyIcon aria-hidden="true" />
            </button>
          </dt>
          <dd title={value}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
