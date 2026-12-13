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
 * page's filters, so looking at an event never rewrites the charts above.
 */
export function EventList({
  catalog,
  sort,
  setSort,
  total,
  selectedKind,
  selectedName,
  onOpen,
}: {
  catalog: CatalogEntry[];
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
      <div className="behavior-panel__header">
        <div className="flex items-center gap-2">
          <h2 id="event-list-title">{tr("事件列表")}</h2>
          <span className="badge badge-ghost badge-sm tabular-nums">{catalog.length}</span>
        </div>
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
          </TableRow>
        </TableHeader>
        <TableBody>
          {catalog.map((entry) => {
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
                    <Cell id={column.id} entry={entry} total={total} />
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}

function Cell({ id, entry, total }: { id: ColumnId; entry: CatalogEntry; total: number }) {
  switch (id) {
    case "name": {
      const label = eventLabel(entry.kind, entry.name);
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
          <strong title={label}>{label}</strong>
          <EventCopyButton value={entry.name} label={tr("复制事件名称")} />
          <ChevronRightIcon className="size-4" aria-hidden="true" />
        </div>
      );
    }
    case "kind":
      return <>{kindLabel(entry.kind)}</>;
    case "events":
      return <>{entry.metric.events.toLocaleString(formatLocale)}</>;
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
