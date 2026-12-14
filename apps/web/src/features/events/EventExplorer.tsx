import type { Directory } from "./ReportDirectory";
import { tr } from "@/i18n/events";
import { useMemo, useState } from "react";
import { ListTreeIcon, TriangleAlertIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MonitoringEmpty } from "@/components/ui/MonitoringEmpty";
import { formatRelative } from "@/features/analytics/format";
import { eventLabel } from "@/features/analytics/labels";
import type { BehaviorAnalyticsResponse, BehaviorFilters, BehaviorKind } from "@/lib/api/analytics";
import { kindLabel } from "./catalog";
import { EventDetailDrawer } from "./EventDetailDrawer";
import { defaultSort, sortEntries } from "./listColumns";
import { EventList } from "./EventList";
import { EventSummary } from "./EventSummary";

export function EventExplorer({
  directory,
  data,
  filters,
  isFetching = false,
  onClearFilters,
  onSelectEvent,
}: {
  directory?: Directory;
  data: BehaviorAnalyticsResponse;
  filters: BehaviorFilters;
  onClearFilters?: () => void;
  /** True while a refetch is in flight; the previous figures stay on screen, dimmed. */
  isFetching?: boolean;
  /** Pass nothing to clear the event filter, or only a kind to filter by type. */
  onSelectEvent: (kind?: BehaviorKind, name?: string) => void;
}) {
  const [sort, setSort] = useState(defaultSort);
  const [search, setSearch] = useState("");
  const sorted = useMemo(() => sortEntries(data.catalog, sort), [data.catalog, sort]);
  const query = search.trim().toLowerCase();
  const withReports =
    directory?.view === "configured"
      ? new Set(directory.items.map(({ report }) => report.kind + ":" + report.event))
      : undefined;
  const rows = sorted.filter(({ kind, name }) => {
    if (withReports && !withReports.has(kind + ":" + name)) return false;
    if (!query) return true;
    const text =
      directory?.metadata.get(kind, name).search ??
      (name + " " + eventLabel(kind, name)).toLowerCase();
    return text.includes(query);
  });
  const [open, setOpen] = useState<
    { kind: BehaviorKind; name: string; samples?: boolean } | undefined
  >(() => {
    const tab = new URLSearchParams(window.location.search).get("detail");
    if ((tab === "overview" || tab === "samples") && filters.eventKind && filters.eventName)
      return { kind: filters.eventKind, name: filters.eventName, samples: tab === "samples" };
  });
  const index = rows.findIndex((row) => row.kind === open?.kind && row.name === open?.name);
  function move(i: number) {
    const row = rows[i];
    if (row) setOpen({ kind: row.kind as BehaviorKind, name: row.name });
  }
  function close() {
    setOpen(undefined);
    const url = new URL(window.location.href);
    if (url.searchParams.has("detail")) {
      url.searchParams.delete("detail");
      url.searchParams.delete("reportSample");
      for (const key of [...url.searchParams.keys()])
        if (key.startsWith("detailAttr.")) url.searchParams.delete(key);
      window.history.replaceState(window.history.state, "", url);
    }
  }
  if (
    (!data.catalog.length || filters.q || filters.eventKind || filters.eventName) &&
    data.totals.events === 0 &&
    !open
  ) {
    const scoped = filters.q || filters.eventKind || filters.eventName || filters.measurement;
    return (
      <MonitoringEmpty
        icon={ListTreeIcon}
        {...(scoped && onClearFilters
          ? { onClear: onClearFilters }
          : {
              title: tr("当前范围没有事件"),
              projectId: filters.projectId,
              setupLabel: tr("接入 SDK"),
            })}
      />
    );
  }
  return (
    <div className="event-explorer" data-fetching={isFetching || undefined}>
      <EventContextBar
        filters={filters}
        freshness={data.freshness}
        isFetching={isFetching}
        onClear={() => onSelectEvent()}
      />
      <EventSummary
        totals={data.totals}
        customChanges={data.customChanges}
        catalog={filters.q || filters.eventKind || filters.eventName ? undefined : data.catalog}
        metadata={directory?.metadata}
        onOpen={(name) => setOpen({ kind: "custom", name })}
      />
      <EventList
        directory={directory}
        catalog={rows}
        search={search}
        setSearch={setSearch}
        sort={sort}
        setSort={setSort}
        // The catalog ignores the selected event and the search, so its shares are of its own
        // sum; the page's totals may describe a narrowed slice.
        total={data.catalog.reduce((sum, entry) => sum + entry.metric.events, 0)}
        selectedKind={filters.eventKind}
        selectedName={filters.eventName}
        onOpen={(kind, name) => setOpen({ kind, name })}
      />
      {open ? (
        <EventDetailDrawer
          metadata={directory?.metadata}
          previous={index > 0 ? () => move(index - 1) : undefined}
          next={index >= 0 && index < rows.length - 1 ? () => move(index + 1) : undefined}
          initialSamples={open.samples}
          filters={filters}
          kind={open.kind}
          name={open.name}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

export function EventFreshness({
  freshness,
}: {
  freshness: BehaviorAnalyticsResponse["freshness"];
}) {
  return freshness.latestReceivedAt
    ? tr("数据更新于 {0}", formatRelative(freshness.ageSeconds))
    : tr("暂无新鲜度信息");
}

function EventContextBar({
  filters,
  freshness,
  isFetching,
  onClear,
}: {
  filters: BehaviorFilters;
  freshness: BehaviorAnalyticsResponse["freshness"];
  isFetching: boolean;
  onClear: () => void;
}) {
  const selected = Boolean(filters.eventKind || filters.eventName);
  const stale = freshness.stale && !isFetching;
  return (
    <>
      {selected ? (
        <div className="event-context__selection">
          <span>{tr("正在查看")}</span>
          <strong>
            {filters.eventName
              ? eventLabel(filters.eventKind ?? "custom", filters.eventName)
              : kindLabel(filters.eventKind ?? "custom")}
          </strong>
          {/* Built-in kinds are named after their only event; saying it twice adds nothing. */}
          {filters.eventKind &&
          filters.eventName &&
          kindLabel(filters.eventKind) !== eventLabel(filters.eventKind, filters.eventName) ? (
            <Badge variant="outline">{kindLabel(filters.eventKind)}</Badge>
          ) : null}
          <Button variant="ghost" size="sm" onClick={onClear}>
            {tr("清除选择")}
          </Button>
        </div>
      ) : null}
      {stale ? (
        <Alert variant="warning" role="status">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>
            <EventFreshness freshness={freshness} />
            {tr("，可能不是最新。")}
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}
