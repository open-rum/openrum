import { ChartInfo } from "@/components/charts/ChartCard";
import { eventLabel } from "@/features/analytics/labels";
import { formatLocale, locale } from "@/i18n";
import { tr } from "@/i18n/events";
import type { BehaviorAnalyticsResponse } from "@/lib/api/analytics";
import { samplingNote, type CatalogEntry } from "./catalog";
import type { EventMetadata } from "./eventMetadata";

type Changes = NonNullable<BehaviorAnalyticsResponse["customChanges"]>;

// Full local catalogs can derive the comparison directly. A server response
// takes precedence because its winners can be outside the visible top 200.
function catalogChanges(entries: CatalogEntry[]) {
  const changes: Changes = {};
  for (const {
    kind,
    name,
    metric: { events },
    previousEvents,
  } of entries) {
    if (kind !== "custom" || previousEvents == null || events === previousEvents) continue;
    const direction = events > previousEvents ? "increase" : "decrease";
    const best = changes[direction];
    const delta = Math.abs(events - previousEvents);
    const peak = best ? Math.abs(best.events - best.previousEvents) : 0;
    if (!best || delta > peak || (delta === peak && name < best.name))
      changes[direction] = { name, events, previousEvents };
  }
  return changes;
}

export function EventSummary({
  customChanges,
  totals,
  catalog,
  metadata,
  onOpen,
}: {
  customChanges?: Changes;
  totals: BehaviorAnalyticsResponse["totals"];
  catalog?: CatalogEntry[];
  metadata?: EventMetadata;
  onOpen: (name: string) => void;
}) {
  const zh = locale === "zh";
  const { events, estimated, uniqueUsers, uniqueSessions } = totals;
  const note = samplingNote(events, estimated);
  const top = catalog?.reduce<CatalogEntry | undefined>(
    (best, item) =>
      item.kind === "custom" && item.metric.events > (best?.metric.events ?? 0) ? item : best,
    undefined,
  );
  const changes = catalog ? (customChanges ?? catalogChanges(catalog)) : undefined;
  const compare = !!catalog && (!!customChanges || catalog.some((e) => e.previousEvents != null));
  const showCustom = !!top || !!changes?.increase || !!changes?.decrease;
  const cards = [
    {
      label: zh ? "触发最多的自定义事件" : "Top custom event",
      item: top
        ? { name: top.name, events: top.metric.events, previousEvents: undefined }
        : undefined,
    },
    { label: zh ? "上涨最多的自定义事件" : "Largest increase · custom", item: changes?.increase },
    { label: zh ? "减少最多的自定义事件" : "Largest decrease · custom", item: changes?.decrease },
  ];
  const stats = [
    [tr("事件次数"), events],
    [zh ? "触发用户" : "Users", uniqueUsers],
    [zh ? "会话数" : "Sessions", uniqueSessions],
  ] as const;
  return (
    <dl
      className={
        "event-summary grid min-w-0 rounded-box border border-base-300 bg-base-100 py-3 gap-y-3 grid-cols-3 " +
        (showCustom ? "min-[1400px]:grid-cols-[1fr_1fr_1fr_2fr_2fr_2fr]" : "")
      }
      aria-label={tr("核心指标")}
    >
      {stats.map(([label, value], index) => (
        <div
          key={label}
          className={"min-w-0 px-3 sm:px-4 " + (index ? "border-l border-base-300" : "")}
        >
          <dt className="flex h-5 items-center gap-1 text-xs text-base-content/65">
            {label}
            {index === 0 && (
              <ChartInfo>
                {zh
                  ? "按所选范围近似去重。"
                  : "Approximate distinct counts for the selected range."}
                {note}
              </ChartInfo>
            )}
          </dt>
          <dd
            className="mt-1 text-lg font-semibold tabular-nums truncate"
            title={value.toLocaleString(formatLocale)}
          >
            {value.toLocaleString(formatLocale)}
          </dd>
        </div>
      ))}
      {showCustom &&
        cards.map(({ label, item }, i) => {
          const name =
            item &&
            (metadata?.get("custom", item.name).displayName ?? eventLabel("custom", item.name));
          const before = item?.previousEvents;
          const value = item ? item.events - (before ?? 0) : 0;
          const hint =
            before != null && item
              ? (zh ? "上周期 " : "Previous ") +
                before.toLocaleString(formatLocale) +
                " → " +
                (zh ? "本周期 " : "Current ") +
                item.events.toLocaleString(formatLocale)
              : undefined;
          const empty =
            i === 0
              ? "—"
              : !compare
                ? zh
                  ? "暂无对比"
                  : "No comparison"
                : i === 1
                  ? zh
                    ? "暂无上涨"
                    : "No increase"
                  : zh
                    ? "暂无减少"
                    : "No decrease";
          return (
            <div
              key={label}
              className={
                "min-w-0 px-3 sm:px-4 border-base-300 col-span-3 sm:col-span-1 flex sm:block items-center justify-between gap-3 " +
                (i ? "sm:border-l" : "min-[1400px]:border-l")
              }
            >
              <dt className="shrink-0 text-xs text-base-content/65 leading-5">{label}</dt>
              <dd className="min-w-0 sm:mt-1">
                {item ? (
                  <button
                    type="button"
                    title={[name, hint].filter(Boolean).join(" · ")}
                    className="flex h-7 max-w-full items-center gap-2 cursor-pointer hover:text-primary"
                    onClick={() => onOpen(item.name)}
                  >
                    <span className="truncate text-sm font-semibold">{name}</span>
                    <span
                      className="text-sm whitespace-nowrap tabular-nums text-base-content/75"
                      aria-label={hint}
                    >
                      {before == null ? "" : value > 0 ? "↑ " : "↓ "}
                      {Math.abs(value).toLocaleString(formatLocale)}
                      {zh ? " 次" : ""}
                    </span>
                  </button>
                ) : (
                  <span className="block text-sm text-base-content/55 leading-7">{empty}</span>
                )}
              </dd>
            </div>
          );
        })}
    </dl>
  );
}
