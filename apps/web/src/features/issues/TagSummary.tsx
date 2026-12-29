import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getIssueTags } from "@/lib/api/issues";
import { tr } from "@/i18n/issues";
import { formatLocale } from "@/i18n";
import {
  CheckIcon,
  CpuIcon,
  GlobeIcon,
  LayersIcon,
  PanelsTopLeftIcon,
  MonitorSmartphoneIcon,
  ServerIcon,
  SmartphoneIcon,
  TagIcon,
  TagsIcon,
  WifiIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import type { IssueDetailResponse, IssueFilters } from "@/lib/api/issues";
import { isNativeSDKPlatform, type SDKPlatform } from "@/lib/api/projects";
import { activeTags, isSearchTag, tagTitle, tagValueLabel, type TagFilterKey } from "./tagLabels";
type Facet = Pick<IssueDetailResponse["facets"]["releases"][number], "value" | "events">;

const segmentColors = [
  "var(--ds-chart-1)",
  "var(--ds-chart-2)",
  "var(--ds-chart-3)",
  "var(--ds-chart-4)",
];

type TagProps = {
  fingerprint: string;
  sdkPlatform?: SDKPlatform;
  facets: IssueDetailResponse["facets"];
  total: number;
  filters: IssueFilters;
  onFilter: (key: TagFilterKey, value: string | undefined) => void;
};

type Tag = [title: string, values: Facet[], filterKey: TagFilterKey | null];

const PREVIEW_TAGS = 3;
const tagIcons: Record<string, typeof TagIcon> = {
  route: PanelsTopLeftIcon,
  browser: PanelsTopLeftIcon,
  "browser.version": PanelsTopLeftIcon,
  os: CpuIcon,
  dist: LayersIcon,
  release: TagIcon,
  deviceType: MonitorSmartphoneIcon,
  "attributes.device.model": SmartphoneIcon,
  "attributes.device.network_type": WifiIcon,
  country: GlobeIcon,
  environment: ServerIcon,
};

function issueTags(facets: IssueDetailResponse["facets"], mobile: boolean): Tag[] {
  const tags: Tag[] = mobile
    ? [
        [tr("版本"), facets.releases, "release"],
        [tr("设备"), facets.deviceTypes, "deviceType"],
        [tr("国家 / 地区"), facets.countries, "country"],
        [tr("环境"), facets.environments, null],
      ]
    : [
        [tr("浏览器"), facets.browsers, "browser"],
        [tr("版本"), facets.releases, "release"],
        [tr("设备"), facets.deviceTypes, "deviceType"],
        [tr("国家 / 地区"), facets.countries, "country"],
        [tr("环境"), facets.environments, null],
      ];
  return tags.filter(([, values]) => values.length);
}

/**
 * Tag preview beside the trend, after Sentry's: the first few tags, each a stacked bar of its
 * top values that opens every value on click, and a button opening all tags in a Sheet.
 */
export function TagPreview(props: TagProps) {
  const [open, setOpen] = useState(false);
  const mobile = isNativeSDKPlatform(props.sdkPlatform);
  // Mobile issues need OS (iOS vs Android on RN), dist, and device model directly in the preview.
  const extra = useExtraTags(props, open || mobile);
  const baseTags = issueTags(props.facets, mobile);
  const previewTags: Tag[] = mobile ? buildMobilePreviewTags(baseTags, extra.data) : baseTags;
  return (
    <div className="issue-tag-preview">
      {previewTags.length ? (
        <TagList tags={previewTags.slice(0, PREVIEW_TAGS)} {...props} />
      ) : (
        <p className="issue-tag-preview__empty">{tr("暂无标签数据")}</p>
      )}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button variant="ghost" size="sm" className="issue-tag-preview__all">
            <TagsIcon data-icon="inline-start" />
            {tr("查看全部标签")}
          </Button>
        </SheetTrigger>
        <SheetContent className="issue-tags-sheet">
          <SheetHeader>
            <SheetTitle>{tr("问题标签")}</SheetTitle>
            <SheetDescription>
              {tr("当前时间与筛选范围内，这个问题所有事件的标签分布。")}
            </SheetDescription>
          </SheetHeader>
          <TagSummary {...props} extra={extra} />
        </SheetContent>
      </Sheet>
    </div>
  );
}

function buildMobilePreviewTags(
  baseTags: Tag[],
  extraTags: Awaited<ReturnType<typeof getIssueTags>> | undefined,
): Tag[] {
  const byField = new Map<string, Facet[]>();
  for (const item of extraTags ?? []) {
    if (item.values.length) byField.set(item.field, item.values);
  }
  const ordered: Tag[] = [];
  const pushExtra = (field: TagFilterKey) => {
    const values = byField.get(field);
    if (values?.length) ordered.push([tagTitle(field), values, field]);
  };
  pushExtra("os");
  const releaseTag = baseTags.find(([, , key]) => key === "release");
  if (releaseTag) ordered.push(releaseTag);
  pushExtra("attributes.device.model");
  pushExtra("dist");
  for (const tag of baseTags) {
    if (tag[2] !== "release") ordered.push(tag);
  }
  return ordered;
}

function TagList({ tags, total, filters, onFilter }: TagProps & { tags: Tag[] }) {
  const selected = activeTags(filters);
  return (
    <ul>
      {tags.map(([title, values, key]) => (
        <li key={key ?? title}>
          <TagRow
            title={title}
            values={values}
            filterKey={key}
            total={total}
            active={key ? selected.get(key) : undefined}
            onFilter={onFilter}
          />
        </li>
      ))}
    </ul>
  );
}

function useExtraTags(props: TagProps, open: boolean) {
  const { filters, fingerprint } = props;
  return useQuery({
    queryKey: ["issue-tags", fingerprint, filters],
    queryFn: ({ signal }) => getIssueTags(filters, fingerprint, signal),
    enabled: open,
    staleTime: 60_000,
    retry: false,
  });
}

function TagSummary({ extra, ...props }: TagProps & { extra: ReturnType<typeof useExtraTags> }) {
  const mobile = isNativeSDKPlatform(props.sdkPlatform);
  const tags = issueTags(props.facets, mobile);
  const custom: Tag[] = [];
  for (const { field, values } of extra.data ?? []) {
    if (import.meta.env.DEV && field === "attributes.tag.devdata.journey") continue;
    if (mobile && field === "browser.version") continue;
    if (!values.length || (field !== "route" && !isSearchTag(field))) continue;
    const group = field.startsWith("attributes.tag.") ? custom : tags;
    group.push([tagTitle(field), values, field]);
  }
  return (
    <div className="issue-tags">
      <h3>{tr("内置标签")}</h3>
      <TagList tags={tags} {...props} />
      <h3>{tr("自定义标签")}</h3>
      {extra.isLoading ? (
        <p role="status">{tr("正在加载标签…")}</p>
      ) : extra.isError ? (
        <Button variant="outline" size="sm" onClick={() => void extra.refetch()}>
          {tr("重新加载标签")}
        </Button>
      ) : custom.length ? (
        <TagList tags={custom} {...props} />
      ) : (
        <p>{tr("当前范围内没有自定义标签")}</p>
      )}
      {custom.length ? <p>{tr("基于原始事件，最多显示 20 个标签，每项前 20 个值。")}</p> : null}
    </div>
  );
}

function TagRow({
  title,
  values,
  filterKey,
  total,
  active,
  onFilter,
}: {
  title: string;
  values: Facet[];
  filterKey: TagFilterKey | null;
  total: number;
  active?: string;
  onFilter: (key: TagFilterKey, value: string | undefined) => void;
}) {
  const sum = Math.max(
    total,
    values.reduce((acc, item) => acc + item.events, 0),
    1,
  );
  const Icon = (filterKey ? tagIcons[filterKey] : undefined) ?? tagIcons.environment ?? TagIcon;
  const top = values[0];
  const segments = values.slice(0, segmentColors.length);
  const label = (value: string) => tagValueLabel(filterKey, value);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="issue-tag"
          data-active={active ? true : undefined}
          aria-label={`${title}：${label(top.value)} ${share(top.events, sum)}`}
        >
          <span className="issue-tag__head">
            <span className="issue-tag__key">
              <Icon aria-hidden="true" className="size-3.5" />
              {title}
            </span>
            <span className="issue-tag__top">
              {active ? <CheckIcon aria-hidden="true" /> : null}
              {label(top.value)}
            </span>
            <span className="issue-tag__share">{share(top.events, sum)}</span>
          </span>
          <span className="issue-tag__bar" aria-hidden="true">
            {segments.map((item, index) => (
              <i
                key={item.value}
                style={{
                  width: `${(item.events / sum) * 100}%`,
                  background: segmentColors[index],
                }}
              />
            ))}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="issue-tag-popover">
        <p className="issue-tag-popover__title">
          {title}
          {filterKey ? (
            <span>{tr("选择一项只看这部分事件")}</span>
          ) : (
            <span>{tr("环境由顶部切换")}</span>
          )}
        </p>
        <ul aria-label={tr("{0}取值", title)}>
          {values.map((item, index) => {
            const selected = active === item.value;
            const content = (
              <>
                <i
                  aria-hidden="true"
                  style={{ background: segmentColors[index] ?? "var(--ds-border-strong)" }}
                />
                <span className="issue-tag-popover__value">
                  {selected ? <CheckIcon aria-hidden="true" /> : null}
                  {label(item.value)}
                </span>
                <span className="issue-tag-popover__count">
                  {item.events.toLocaleString(formatLocale)}
                  <small>{share(item.events, sum)}</small>
                </span>
              </>
            );
            return (
              <li key={item.value}>
                {filterKey && item.value ? (
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onFilter(filterKey, selected ? undefined : item.value)}
                  >
                    {content}
                  </button>
                ) : (
                  <div>{content}</div>
                )}
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function share(part: number, total: number) {
  return `${Math.round((part / total) * 100)}%`;
}
