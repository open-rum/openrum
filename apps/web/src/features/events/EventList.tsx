import { FilterMenu, FilterOption } from "@/components/filters/FilterMenu";
import { EventDelta } from "./EventDelta";
import { EventInfoEditor, EventType } from "./EventInfoEditor";
import { ReportMenu, type Directory } from "./ReportDirectory";
import { locale } from "@/i18n";
import { Input } from "@/components/ui/input";
import { tr } from "@/i18n/events";
import { formatLocale } from "@/i18n";
import { useState } from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  Columns3Icon,
  FileTextIcon,
  MousePointerClickIcon,
  RouteIcon,
  SearchIcon,
  ZapIcon,
  ChevronRightIcon,
} from "lucide-react";
import { EventCopyButton } from "./EventCopyButton";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatPercent } from "@/features/analytics/format";
import { eventLabel } from "@/features/analytics/labels";
import type { BehaviorKind } from "@/lib/api/analytics";
import { kindLabel, type CatalogEntry } from "./catalog";
import {
  defaultColumns,
  listColumns,
  nextSort,
  perUser,
  readColumns,
  writeColumns,
  type ColumnId,
  type SortState,
} from "./listColumns";

/**
 * One row per event the Project reports. Which columns show is the reader's choice and is
 * remembered in this browser; a row opens that event's drawer rather than changing the
 * page's filters.
 */
export function EventList({
  directory,
  catalog: entries,
  search,
  setSearch,
  sort,
  setSort,
  total,
  selectedKind,
  selectedName,
  onOpen,
}: {
  directory?: Directory;
  catalog: CatalogEntry[];
  search: string;
  setSearch: (value: string) => void;
  sort: SortState;
  setSort: (next: SortState) => void;
  /** Events across the whole range, the denominator for the share column. */
  total: number;
  selectedKind?: BehaviorKind;
  selectedName?: string;
  onOpen: (kind: BehaviorKind, name: string) => void;
}) {
  const [columns, setColumns] = useState<ColumnId[]>(readColumns);
  const visible = listColumns.filter((column) => columns.includes(column.id));

  function choose(next: ColumnId[]) {
    const ordered = listColumns.map((column) => column.id).filter((id) => next.includes(id));
    setColumns(ordered);
    writeColumns(ordered);
  }

  return (
    <section className="behavior-panel event-list" aria-labelledby="event-list-title">
      <div className="behavior-panel__header flex-wrap">
        <div className="flex items-center gap-2 whitespace-nowrap">
          <h2 id="event-list-title">{tr("事件列表")}</h2>
          <span className="badge badge-ghost badge-sm tabular-nums">{entries.length}</span>
        </div>
        <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
          {directory && (
            <FilterMenu
              compact
              label={tr("事件筛选")}
              trigger={directory.view === "configured" ? tr("仅有报表") : undefined}
              onClear={
                directory.view === "configured" || search
                  ? () => {
                      directory.setReportsOnly(false);
                      setSearch("");
                    }
                  : undefined
              }
            >
              <FilterOption
                checked={directory.view === "configured"}
                onChange={() => directory.setReportsOnly(directory.view !== "configured")}
              >
                {locale === "zh" ? "仅看已有报表的事件" : "Only events with reports"}
              </FilterOption>
            </FilterMenu>
          )}
          <Input
            className="input-sm min-w-0 w-full sm:w-60 sm:max-w-[30vw]"
            leading={<SearchIcon className="size-3.5 shrink-0 text-base-content/70" aria-hidden />}
            aria-label={tr("搜索事件")}
            type="search"
            placeholder={tr("搜索事件")}
            title={
              locale === "zh" ? "搜索事件名、显示名称或描述" : "Find by name, key or description"
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <Columns3Icon data-icon="inline-start" />
                {tr("列")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>{tr("显示的列")}</DropdownMenuLabel>
              {listColumns.map((column) => (
                <DropdownMenuCheckboxItem
                  key={column.id}
                  checked={columns.includes(column.id)}
                  disabled={column.fixed}
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(checked) =>
                    choose(
                      checked ? [...columns, column.id] : columns.filter((id) => id !== column.id),
                    )
                  }
                >
                  <span className="event-list__column-option">
                    {column.label}
                    {column.hint ? <small>{column.hint}</small> : null}
                  </span>
                </DropdownMenuCheckboxItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem
                checked={false}
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={() => choose(defaultColumns)}
              >
                {tr("恢复默认")}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            {visible.map((column) => {
              const active = sort.key === column.id;
              return (
                <TableHead
                  key={column.id}
                  aria-sort={
                    active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"
                  }
                  data-column={column.id}
                  className={column.id === "name" ? "event-list__name" : undefined}
                >
                  <button
                    type="button"
                    className="event-sort"
                    title={column.hint}
                    data-active={active || undefined}
                    onClick={() => setSort(nextSort(sort, column.id))}
                  >
                    {column.label}
                    {column.id === "events" && entries.some((e) => e.previousEvents != null) && (
                      <span className="hidden sm:inline text-xs font-normal text-base-content/60">
                        {locale === "zh" ? " / 环比" : " / Change"}
                      </span>
                    )}
                    {active ? (
                      sort.direction === "asc" ? (
                        <ArrowUpIcon aria-hidden="true" />
                      ) : (
                        <ArrowDownIcon aria-hidden="true" />
                      )
                    ) : null}
                  </button>
                </TableHead>
              );
            })}
            {directory && (
              <TableHead className="text-right max-sm:sticky max-sm:right-0 max-sm:bg-base-100 max-sm:px-1">
                {locale === "zh" ? "报表与分析" : "Reports & analysis"}
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((entry) => {
            const selected = entry.kind === selectedKind && entry.name === selectedName;
            const open = () => onOpen(entry.kind as BehaviorKind, entry.name);
            return (
              <TableRow
                key={`${entry.kind}:${entry.name}`}
                tabIndex={0}
                aria-selected={selected}
                data-state={selected ? "selected" : undefined}
                className="cursor-pointer"
                onClick={open}
                onKeyDown={(key) => {
                  if (key.target !== key.currentTarget) return;
                  if (key.key === "Enter" || key.key === " ") {
                    key.preventDefault();
                    open();
                  }
                }}
              >
                {visible.map((column) => (
                  <TableCell key={column.id} data-column={column.id}>
                    <Cell
                      directory={directory}
                      showType={!columns.includes("kind")}
                      id={column.id}
                      entry={entry}
                      total={total}
                    />
                  </TableCell>
                ))}
                {directory && (
                  <TableCell className="max-sm:sticky max-sm:right-0 max-sm:bg-base-100 max-sm:px-1">
                    <ReportMenu directory={directory} kind={entry.kind} name={entry.name} />
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {!entries.length && (
        <div className="p-8 text-center text-sm text-base-content/60">
          {directory?.view === "configured" && !search.trim()
            ? locale === "zh"
              ? "当前范围内的事件均未保存报表"
              : "No events with reports in this range"
            : locale === "zh"
              ? "没有匹配的事件"
              : "No matching events"}
        </div>
      )}
    </section>
  );
}

function Cell({
  id,
  entry,
  total,
  directory,
  showType,
}: {
  directory?: Directory;
  showType: boolean;
  id: ColumnId;
  entry: CatalogEntry;
  total: number;
}) {
  switch (id) {
    case "name": {
      const info = directory?.metadata.get(entry.kind, entry.name);
      const label = info?.displayName ?? eventLabel(entry.kind, entry.name);
      const Icon =
        {
          page_view: FileTextIcon,
          click: MousePointerClickIcon,
          navigation: RouteIcon,
          custom: ZapIcon,
        }[entry.kind] ?? ZapIcon;
      return (
        <div className="event-name">
          <span title={kindLabel(entry.kind)}>
            <Icon className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <strong title={info?.description || label}>{label}</strong>
              {directory && showType && (
                <div className="hidden sm:block">
                  <EventType kind={entry.kind} name={entry.name} />
                </div>
              )}
            </div>
            {info && label !== entry.name && (
              <div className="text-xs text-base-content/60 mt-0.5 break-all whitespace-normal">
                {entry.kind === "click" ? "ui.click" : entry.name}
              </div>
            )}
          </div>
          {directory && (
            <div className="hidden sm:block">
              <EventInfoEditor kind={entry.kind} name={entry.name} metadata={directory.metadata} />
            </div>
          )}
          <EventCopyButton value={entry.name} label={tr("复制事件名称")} />
          <ChevronRightIcon className="size-4" aria-hidden="true" />
        </div>
      );
    }
    case "kind":
      return directory ? (
        <EventType kind={entry.kind} name={entry.name} />
      ) : (
        <>{kindLabel(entry.kind)}</>
      );
    case "events":
      return (
        <>
          {entry.metric.events.toLocaleString(formatLocale)}
          <EventDelta value={entry.metric.events} previous={entry.previousEvents} />
        </>
      );
    case "share":
      return (
        <div className="event-share">
          <span className="event-bar" aria-hidden="true">
            <i style={{ width: `${total ? (entry.metric.events / total) * 100 : 0}%` }} />
          </span>
          {formatPercent(entry.metric.events, total)}
        </div>
      );
    case "users":
      return <>{entry.metric.uniqueUsers.toLocaleString(formatLocale)}</>;
    case "sessions":
      return <>{entry.metric.uniqueSessions.toLocaleString(formatLocale)}</>;
    case "perUser":
      return <>{perUser(entry).toLocaleString(formatLocale, { maximumFractionDigits: 1 })}</>;
    case "estimated":
      return <>{Math.round(entry.metric.estimated).toLocaleString(formatLocale)}</>;
  }
}
