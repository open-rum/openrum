import { EventInfoEditor, EventType } from "./EventInfoEditor";
import type { EventMetadata } from "./eventMetadata";
import { tr } from "@/i18n/events";
import { analysisLink } from "@/features/analytics/reports/links";
import { formatLocale, locale } from "@/i18n";
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  ChartColumn,
  ArrowUpIcon,
  ArrowDownIcon,
  ChartLineIcon,
  ListIcon,
  XIcon,
} from "lucide-react";
import { AsyncError, AsyncLoading } from "@/components/ui/AsyncState";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RenderErrorBoundary } from "@/components/ui/RenderErrorBoundary";
import { useStableDrawerLayout } from "@/components/ui/useStableDrawerLayout";
import { eventLabel } from "@/features/analytics/labels";
import {
  serializeBehaviorFilters,
  getBehaviorAnalytics,
  getBehaviorSamples,
  type BehaviorDimension,
  type BehaviorFilters,
  type BehaviorKind,
} from "@/lib/api/analytics";
import { TIME_SERIES_MAX_POINTS } from "@/lib/charts/timeSeries";
import { appendTerms } from "@/lib/search/query";
import { formatTerm } from "@/lib/search/terms";
import { kindLabel } from "./catalog";
import { EventDetailOverview } from "./EventDetailOverview";
import { EventCopyButton } from "./EventCopyButton";
import { EventSamples } from "./EventSamples";

type ChosenValue = { property: string; value: string };

const chosenKey = (item: ChosenValue) => `${item.property}\u0000${item.value}`;

const valueTerm = (item: ChosenValue) =>
  formatTerm({
    field: `attributes.${item.property}`,
    negated: false,
    operator: "eq",
    values: [item.value],
  });

/**
 * Everything about one event in the page's time range, in two tabs like the API detail: an
 * overview of its figures, properties and distribution, and its recent raw samples. It runs
 * its own queries, so opening an event never changes the page, and property values chosen
 * here narrow only the drawer. The page retains its own query.
 */
type DetailProps = {
  metadata?: EventMetadata;
  filters: BehaviorFilters;
  kind: BehaviorKind;
  name: string;
  onClose: () => void;
  previous?: () => void;
  next?: () => void;
  initialSamples?: boolean;
};

// Keep Vaul mounted when moving between rows. Reset only event-specific queries and filters.
export function EventDetailDrawer(props: DetailProps) {
  const [drawer, setDrawer] = useState<HTMLDivElement | null>(null);
  const chartReady = useStableDrawerLayout(drawer);
  return (
    <Drawer open direction="right" onOpenChange={(open) => !open && props.onClose()}>
      <DrawerContent
        ref={setDrawer}
        className="event-detail-drawer"
        onKeyDown={(event) => {
          if (
            event.defaultPrevented ||
            event.altKey ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            (event.target as HTMLElement).closest(
              'input,select,textarea,[role="tab"],[role="combobox"],[role="listbox"],[role="slider"],[contenteditable=true]',
            )
          )
            return;
          const move =
            event.key === "ArrowUp"
              ? props.previous
              : event.key === "ArrowDown"
                ? props.next
                : undefined;
          if (move) {
            event.preventDefault();
            move();
            drawer?.focus({ preventScroll: true });
          }
        }}
      >
        <EventDetail
          key={JSON.stringify([props.kind, props.name])}
          {...props}
          chartReady={chartReady}
        />
      </DrawerContent>
    </Drawer>
  );
}

function EventDetail({
  metadata,
  filters,
  kind,
  name,
  onClose,
  previous,
  next,
  initialSamples = false,
  chartReady,
}: DetailProps & { chartReady: boolean }) {
  const info = metadata?.get(kind, name);
  const [property, setProperty] = useState(() => metadata?.property(kind, name) ?? "");
  const [group, setGroup] = useState<BehaviorDimension | undefined>(
    filters.dimension === "country" ? undefined : filters.dimension,
  );
  const dimension = group ?? "country";
  const [measurement, setMeasurement] = useState<string | undefined>(() =>
    filters.eventName === name ? filters.measurement : undefined,
  );
  const [chosen, setChosen] = useState<ChosenValue[]>(() => {
    const params = new URLSearchParams(window.location.search);
    if (
      params.get("eventKind") !== kind ||
      params.get("eventName") !== name ||
      !params.has("detail")
    )
      return [];
    return [...params].flatMap(([key, value]) =>
      key.startsWith("detailAttr.") && key.length > 11 ? [{ property: key.slice(11), value }] : [],
    );
  });
  const [tab, setTab] = useState(initialSamples ? "samples" : "overview");
  const [samplesOpened, setSamplesOpened] = useState(initialSamples);
  const openSamples = () => {
    setTab("samples");
    setSamplesOpened(true);
  };
  const q = chosen.length ? appendTerms(filters.q ?? "", chosen.map(valueTerm)) : filters.q;
  const scoped: BehaviorFilters = {
    ...filters,
    eventKind: kind,
    eventName: name,
    dimension,
    measurement,
    q,
  };
  const request = { ...scoped, projection: "detail" as const, maxPoints: TIME_SERIES_MAX_POINTS };
  const query = useQuery({
    queryKey: ["event-detail", request],
    queryFn: ({ signal }) => getBehaviorAnalytics(request, signal),
    // Switching the distribution keeps the figures on screen instead of blanking the drawer.
    placeholderData: keepPreviousData,
  });
  // The distribution and measurement do not change which events are sampled.
  const sampleFilters: BehaviorFilters = {
    ...scoped,
    dimension: "country",
    measurement: undefined,
  };
  // Samples scan raw events, so they are read once the tab is first opened, then kept.
  const samples = useQuery({
    queryKey: ["behavior-samples", sampleFilters],
    queryFn: ({ signal }) => getBehaviorSamples(sampleFilters, signal),
    enabled: samplesOpened,
  });
  const data = query.data;
  const chosenKeys = new Set(chosen.map(chosenKey));
  const toggleValue = (property: string, value: string) => {
    const item = { property, value };
    setChosen((current) =>
      current.some((entry) => chosenKey(entry) === chosenKey(item))
        ? current.filter((entry) => chosenKey(entry) !== chosenKey(item))
        : // One value per property: a second value of the same property replaces the first.
          [...current.filter((entry) => entry.property !== property), item],
    );
  };

  const share = new URL(window.location.href);
  share.search = serializeBehaviorFilters({ ...scoped, q: filters.q }).toString();
  for (const { property, value } of chosen) share.searchParams.set("detailAttr." + property, value);
  share.searchParams.set("detail", tab);
  const analysis = new URL(analysisLink(filters.projectId, kind, name), window.location.href);
  if (group) analysis.searchParams.set("detailGroup", group);
  for (const { property, value } of chosen)
    if (value) analysis.searchParams.set("detailAttr." + property, value);
  const rawName = kind === "click" ? "ui.click" : name;
  const title = info?.displayName ?? eventLabel(kind, name);
  const dateOptions = {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  } as const;
  return (
    <>
      <DrawerHeader className="event-detail-drawer__header">
        <div className="flex items-center gap-1">
          <DrawerTitle title={title} className="truncate">
            {title}
          </DrawerTitle>
          {metadata && <EventInfoEditor kind={kind} name={name} metadata={metadata} />}
          <EventCopyButton value={rawName} label={tr("复制事件名称")} />
        </div>
        <div className="event-detail-actions">
          {kind === "custom" && (
            <a className="btn btn-primary btn-sm mr-1" href={analysis.href}>
              <ChartColumn size={15} className="max-sm:hidden" />
              {locale === "zh" ? "分析" : "Analyze"}
            </a>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={!previous}
            onClick={previous}
            title={tr("上一个事件")}
            aria-label={tr("上一个事件")}
          >
            <ArrowUpIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={!next}
            onClick={next}
            title={tr("下一个事件")}
            aria-label={tr("下一个事件")}
          >
            <ArrowDownIcon />
          </Button>
          <EventCopyButton link value={share.href} label={tr("复制事件详情链接")} />
          <Button variant="ghost" size="icon-sm" aria-label={tr("关闭事件详情")} onClick={onClose}>
            <XIcon />
          </Button>
        </div>
        <div className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-base-content/65">
          {metadata ? <EventType kind={kind} name={name} /> : kindLabel(kind)}
          {title !== rawName && (
            <code className="truncate max-w-full" title={rawName}>
              {rawName}
            </code>
          )}
          <DrawerDescription>
            {filters.environment || tr("全部环境")} ·{" "}
            {filters.from.toLocaleString(formatLocale, dateOptions)} –{" "}
            {filters.to.toLocaleString(formatLocale, dateOptions)}
          </DrawerDescription>
        </div>
        {info?.description && (
          <p className="col-span-full text-sm whitespace-pre-wrap break-words max-h-16 overflow-auto text-base-content/75">
            {info.description}
          </p>
        )}
      </DrawerHeader>
      {chosen.length ? (
        <div className="event-detail-drawer__chosen" aria-label={tr("详情筛选")}>
          <span>{tr("只看")}</span>
          {chosen.map((item) => (
            <span key={chosenKey(item)} className="event-detail-drawer__chip">
              <code>
                {item.property} = {item.value || tr("空值")}
              </code>
              <button
                type="button"
                aria-label={tr("移除 {0} = {1}", item.property, item.value || tr("空值"))}
                onClick={() => toggleValue(item.property, item.value)}
              >
                <XIcon aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <Tabs
        value={tab}
        onValueChange={(next) => {
          if (next === "samples") openSamples();
          else setTab(next);
        }}
        className="api-detail-tabs"
      >
        <TabsList variant="line" aria-label={tr("事件详情分区")} className="api-detail-tablist">
          <TabsTrigger value="overview">
            <ChartLineIcon aria-hidden="true" />
            {tr("概览")}
          </TabsTrigger>
          <TabsTrigger value="samples">
            <ListIcon aria-hidden="true" />
            {tr("样本")}
            {samples.data ? (
              <span className="api-detail-tab-count">{samples.data.samples.length}</span>
            ) : null}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="event-detail-drawer__body">
          {query.isLoading ? (
            <AsyncLoading label={tr("正在加载事件详情")}>
              <Skeleton className="h-64" />
            </AsyncLoading>
          ) : null}
          {query.error ? (
            <AsyncError
              error={query.error}
              title={tr("事件详情加载失败")}
              remediation={tr("可以缩短时间范围后重试。")}
              onRetry={() => void query.refetch()}
            />
          ) : null}
          {data ? (
            <RenderErrorBoundary
              fallback={(retry) => (
                <AsyncError
                  error={null}
                  title={tr("事件概览暂时无法显示")}
                  remediation={tr("请重试，或查看该事件的样本。")}
                  onRetry={retry}
                  action={
                    <Button type="button" size="sm" variant="outline" onClick={openSamples}>
                      {tr("查看样本")}
                    </Button>
                  }
                />
              )}
            >
              <EventDetailOverview
                data={data}
                chartReady={chartReady}
                dimension={dimension}
                measurement={measurement}
                chosen={chosenKeys}
                field={property}
                onFieldChange={(value) => {
                  setProperty(value);
                  metadata?.setProperty(kind, name, value);
                }}
                onChangeDimension={setGroup}
                onSelectMeasurement={setMeasurement}
                onToggleValue={toggleValue}
              />
            </RenderErrorBoundary>
          ) : null}
        </TabsContent>
        <TabsContent value="samples" className="event-detail-drawer__body">
          <RenderErrorBoundary
            fallback={(retry) => (
              <AsyncError
                error={null}
                title={tr("事件样本暂时无法显示")}
                remediation={tr("请重试，或返回事件概览。")}
                onRetry={retry}
              />
            )}
          >
            <EventSamples
              projectId={filters.projectId}
              range={{ from: filters.from, to: filters.to }}
              page={samples.data}
              isLoading={samples.isLoading}
              error={samples.error}
              onRetry={() => void samples.refetch()}
            />
          </RenderErrorBoundary>
        </TabsContent>
      </Tabs>
    </>
  );
}
