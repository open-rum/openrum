import { tr } from "@/i18n/events";
import { formatLocale } from "@/i18n";
import { Fragment, useEffect, useRef } from "react";
import type { SessionTimeline, SessionTimelineEvent } from "@/lib/api/sessions";
import { cn } from "@/lib/utils";
import { repeatLabel } from "@/features/issues/eventFacts";
import {
  TimelineContent,
  TimelineEventContent,
  TimelineGap,
} from "@/features/sessions/TimelineEvent";
import {
  eventDescription,
  eventTone,
  relativeTime,
} from "@/features/sessions/timelinePresentation";
import { localizeTimelineEvent } from "@/features/sessions/timelineTitle";
import { parseBehaviorTimelineItem } from "./timeline";

export function BehaviorTimeline({
  breadcrumbs,
  errorTimestamp,
  sessionTimeline,
  projectId,
  currentIssueFingerprint,
  from,
  to,
  anchorEventId,
  newestFirst = false,
  scrollToAnchor = true,
  eventHref,
}: {
  breadcrumbs: string[];
  errorTimestamp?: string;
  sessionTimeline?: SessionTimeline;
  projectId?: string;
  currentIssueFingerprint?: string;
  from?: string;
  to?: string;
  anchorEventId?: string;
  /** Latest first, so an error reads before what led to it. */
  newestFirst?: boolean;
  /** Leave false where the timeline sits inside a page that must not jump on load. */
  scrollToAnchor?: boolean;
  /** Optional link from each session event into the full session detail timeline. */
  eventHref?: (event: SessionTimeline["events"][number]) => string;
}) {
  const anchorRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (scrollToAnchor && typeof anchorRef.current?.scrollIntoView === "function") {
      anchorRef.current.scrollIntoView({ block: "center" });
    }
  }, [anchorEventId, sessionTimeline, scrollToAnchor]);
  if (sessionTimeline?.events.length) {
    const reference = errorTimestamp ?? sessionTimeline.session.startedAt;
    const events = sessionTimeline.events.map(localizeTimelineEvent);
    const previousRoutes = previousRouteOf(events);
    if (newestFirst) events.reverse();
    return (
      <>
        {sessionTimeline.truncated ? (
          <p className="timeline-limit-note">{tr("仅展示最早 100 个事件，后续事件已截断。")}</p>
        ) : null}
        <ol className="session-timeline-list behavior-timeline" aria-label={tr("会话行为时间线")}>
          {events.map((event, index) => {
            const isAnchor = event.eventId === anchorEventId;
            const issueHref =
              event.kind === "error" &&
              event.fingerprint &&
              event.fingerprint !== currentIssueFingerprint &&
              projectId
                ? issueLink(projectId, event.fingerprint, from, to)
                : undefined;
            return (
              <Fragment key={event.eventId}>
                <TimelineGap previous={events[index - 1]?.timestamp} at={event.timestamp} />
                <li
                  ref={isAnchor ? anchorRef : undefined}
                  className={cn(
                    "session-timeline-event",
                    event.kind === "web_vital" && "is-compact",
                    isAnchor && "is-selected",
                  )}
                  data-kind={event.kind}
                  data-tone={eventTone(event)}
                  data-anchor={isAnchor || undefined}
                  aria-current={isAnchor || undefined}
                >
                  <TimelineEventContent
                    event={event}
                    time={
                      <BehaviorTime
                        at={event.timestamp}
                        reference={reference}
                        error={!!errorTimestamp}
                      />
                    }
                    href={eventHref?.(event)}
                    marker={isAnchor ? <AnchorBadge error={event.kind === "error"} /> : null}
                    description={behaviorDescription(event, previousRoutes.get(event.eventId))}
                  >
                    {issueHref ? (
                      <a
                        className="self-start text-xs font-medium underline underline-offset-2"
                        href={issueHref}
                      >
                        {tr("查看 Issue 与源码")}
                      </a>
                    ) : null}
                  </TimelineEventContent>
                </li>
              </Fragment>
            );
          })}
        </ol>
      </>
    );
  }
  if (!breadcrumbs.length) {
    return <p className="issue-empty-copy">{tr("该错误发生前没有采集到用户行为。")}</p>;
  }

  const crumbs = breadcrumbs.map(parseBehaviorTimelineItem);
  const items = errorTimestamp
    ? [
        ...crumbs,
        {
          category: "error" as const,
          timestamp: errorTimestamp,
          title: tr("错误发生"),
          description: tr("时间线在此处进入当前错误事件。"),
          metadata: [],
        },
      ]
    : crumbs;
  if (newestFirst) items.reverse();
  return (
    <ol className="session-timeline-list behavior-timeline" aria-label={tr("会话行为时间线")}>
      {items.map((item, index) => {
        const anchor = item.category === "error";
        return (
          <Fragment key={index}>
            <TimelineGap previous={items[index - 1]?.timestamp} at={item.timestamp} />
            <li
              ref={anchor ? anchorRef : undefined}
              data-kind={item.category}
              className={cn("session-timeline-event", anchor && "is-selected")}
              data-tone={breadcrumbTones[item.category]}
              data-anchor={anchor || undefined}
              aria-current={anchor || undefined}
            >
              <TimelineContent
                kind={item.category}
                time={<BehaviorTime at={item.timestamp} reference={errorTimestamp} error />}
                headline={
                  <>
                    <strong>{item.title}</strong>
                    {anchor ? <AnchorBadge error /> : null}
                  </>
                }
              >
                <small>{item.description}</small>
                {item.metadata.length ? (
                  <span className="font-mono text-xs text-base-content/70">
                    {item.metadata
                      .map(([key, value]) => labelForMetadata(key) + "=" + value)
                      .join(" · ")}
                  </span>
                ) : null}
              </TimelineContent>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}

const breadcrumbTones = {
  navigation: "info",
  click: "primary",
  custom: "secondary",
  other: "neutral",
  error: "error",
} as const;

function AnchorBadge({ error }: { error: boolean }) {
  return (
    <span
      className={cn("badge badge-soft badge-xs shrink-0", error ? "badge-error" : "badge-primary")}
    >
      {tr("当前事件")}
    </span>
  );
}

function BehaviorTime({
  at,
  reference,
  error,
}: {
  at?: string;
  reference?: string;
  error: boolean;
}) {
  if (!at) return <span />;
  const date = new Date(at);
  if (!Number.isFinite(date.getTime()))
    return <span className="session-timeline-event__time">{at}</span>;
  const offset = reference ? relativeTime(reference, at) : "";
  const label = error ? tr("错误") : tr("会话开始");
  const title = [date.toLocaleString(formatLocale), offset && label + " " + offset]
    .filter(Boolean)
    .join(" · ");
  return (
    <time className="session-timeline-event__time" dateTime={at} title={title} aria-label={title}>
      {error && reference && Date.parse(reference) === date.getTime() ? tr("错误时") : offset}
      <span className="block text-[11px] font-normal text-base-content/70">
        {date.toLocaleTimeString(formatLocale, { hourCycle: "h23" })}
      </span>
    </time>
  );
}

// Ungrouped previews need the page context that the session stage header supplies.
function behaviorDescription(event: SessionTimelineEvent, previousRoute?: string) {
  const route = event.route || event.pageUrl || "";
  const page = event.kind === "navigation" || event.kind === "page_view";
  const details = eventDescription(event, route);
  return [
    previousRoute && tr("来自 {0}", previousRoute),
    details,
    event.kind === "error" && event.handled && tr("已捕获"),
    event.kind === "error" && repeatLabel(event.repeatCount),
    !page && route,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** For each navigation, the route the person was on before it. */
function previousRouteOf(events: SessionTimelineEvent[]) {
  const previous = new Map<string, string>();
  let route: string | undefined;
  for (const event of events) {
    if (event.kind !== "navigation" && event.kind !== "page_view") continue;
    if (event.kind === "navigation" && route && route !== event.route)
      previous.set(event.eventId, route);
    route = event.route || route;
  }
  return previous;
}

function issueLink(projectId: string, fingerprint: string, from?: string, to?: string) {
  const parameters = new URLSearchParams();
  if (from) parameters.set("from", from);
  if (to) parameters.set("to", to);
  const suffix = parameters.size ? `?${parameters}` : "";
  return `/projects/${encodeURIComponent(projectId)}/issues/${encodeURIComponent(fingerprint)}${suffix}`;
}

function labelForMetadata(key: string) {
  return (
    {
      route: tr("路由"),
      element: tr("元素"),
      role: tr("角色"),
      name: tr("名称"),
      input_type: tr("输入类型"),
    }[key] ?? key
  );
}
