import type { ReactNode } from "react";
import { tr } from "@/i18n/sessions";
import { ResourceTypeIcon } from "@/features/resources/ResourceTypeIcon";
import { resourceTypeLabel, resourceURLParts } from "@/lib/api/resources";
import type { SessionEventKind, SessionTimelineEvent } from "@/lib/api/sessions";
import { ConsoleLink } from "@/components/layout/ConsolePage";
import { cn } from "@/lib/utils";
import {
  eventIcons,
  eventLabel,
  eventStatusBadge,
  formatGap,
  formatMetric,
  splitApiUrl,
} from "./timelinePresentation";

export function TimelineGap({ previous, at }: { previous?: string; at?: string }) {
  if (!previous || !at) return null;
  // Issue previews run backwards. A pause always belongs between adjacent moments.
  const gap = Math.abs(Date.parse(at) - Date.parse(previous));
  if (!Number.isFinite(gap) || gap < 3000) return null;
  return (
    <li className="session-timeline-gap" aria-hidden="true">
      <span className="session-timeline-gap__rail" />
      <span className="session-timeline-gap__pill">
        {tr("停顿")} {formatGap(gap)}
      </span>
    </li>
  );
}

// Both read-only lists and selectable session buttons use the same three columns.
export function TimelineContent({
  kind,
  time,
  headline,
  children,
}: {
  kind: SessionEventKind | "other";
  time: ReactNode;
  headline: ReactNode;
  children?: ReactNode;
}) {
  const Icon = eventIcons[kind];
  return (
    <>
      {time}
      <span className="session-timeline-event__icon" data-kind={kind} aria-hidden="true">
        <Icon />
      </span>
      <span className="session-timeline-event__content">
        <span className="session-timeline-event__title-row">{headline}</span>
        {children}
      </span>
    </>
  );
}

export function TimelineEventContent({
  event,
  time,
  description,
  href,
  marker,
  children,
}: {
  event: SessionTimelineEvent;
  time: ReactNode;
  description: string;
  href?: string;
  marker?: ReactNode;
  children?: ReactNode;
}) {
  const badge = eventStatusBadge(event);
  const title =
    event.kind === "log" && event.logMessage && badge ? (
      <strong className="truncate">{event.logMessage}</strong>
    ) : (
      <TimelineEventHeadline event={event} />
    );
  const headline = (
    <>
      {href ? (
        <ConsoleLink href={href} className="min-w-0 hover:underline">
          {title}
        </ConsoleLink>
      ) : (
        title
      )}
      {badge ? (
        <span className={cn("badge badge-soft badge-xs shrink-0", badge.className)}>
          {badge.label}
        </span>
      ) : null}
      {marker}
      {(event.kind === "api" || (event.kind === "resource" && event.resourceSuccess !== false)) &&
      event.durationMs !== undefined ? (
        <span className="ml-auto shrink-0 font-mono text-xs tabular-nums text-base-content/70">
          {Math.round(event.durationMs)} ms
        </span>
      ) : null}
    </>
  );
  return (
    <TimelineContent kind={event.kind} time={time} headline={headline}>
      {description ? <small title={description}>{description}</small> : null}
      {children}
    </TimelineContent>
  );
}

function TimelineEventHeadline({ event }: { event: SessionTimelineEvent }) {
  if (event.kind === "resource") {
    const parts = resourceURLParts(event.resourceUrl || event.title);
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="badge badge-outline badge-xs shrink-0 gap-1">
          <ResourceTypeIcon type={event.resourceType ?? "other"} className="size-3" />
          {resourceTypeLabel(event.resourceType ?? "other")}
        </span>
        <strong className="truncate font-mono text-[13px]" title={event.resourceUrl || event.title}>
          {parts.name}
        </strong>
        {parts.host ? (
          <span className="hidden truncate font-mono text-xs text-base-content/70 md:inline">
            {parts.host}
          </span>
        ) : null}
      </span>
    );
  }
  if (event.kind === "api") {
    const parsed = splitApiUrl(event.apiUrl || event.title);
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="badge badge-outline badge-xs shrink-0 font-mono">
          {event.apiMethod || "REQ"}
        </span>
        <strong className="truncate font-mono text-[13px]" title={event.apiUrl || event.title}>
          {parsed.path}
        </strong>
        {parsed.host ? (
          <span className="hidden truncate font-mono text-xs text-base-content/70 md:inline">
            {parsed.host}
          </span>
        ) : null}
      </span>
    );
  }
  if (event.kind === "web_vital") {
    return (
      <span className="flex min-w-0 items-baseline gap-1.5 text-[13px]">
        <span className="font-mono font-medium text-base-content/75">
          {event.metricName || event.title}
        </span>
        <span className="font-mono tabular-nums text-base-content">{formatMetric(event)}</span>
      </span>
    );
  }
  if (event.kind === "page_view" || event.kind === "navigation") {
    const prefix = event.kind === "navigation" ? tr("导航至") : tr("访问");
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="shrink-0 text-xs text-base-content/70">{prefix}</span>
        <strong className="truncate font-mono text-[13px]">
          {event.route || event.title || event.pageUrl}
        </strong>
      </span>
    );
  }
  return <strong className="truncate">{eventLabel(event)}</strong>;
}
