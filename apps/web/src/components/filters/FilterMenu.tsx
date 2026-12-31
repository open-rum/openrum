import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ChevronDownIcon, ChevronRightIcon, SlidersHorizontalIcon, SearchIcon } from "lucide-react";
import { tr } from "@/i18n";
import { countryLabel, deviceLabel } from "@/features/filters/dimensionLabels";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { SearchQueryField, SearchQueryOption } from "@/components/filters/SearchQueryInput";
import { queryTerms } from "@/lib/search/query";
import { parseTerm } from "@/lib/search/terms";
import type { useSearchSuggest } from "@/lib/search/useSearchSuggest";
import { queryDimension } from "./filterQuery";

type Suggest = ReturnType<typeof useSearchSuggest>;

function displayValue(field: SearchQueryField, value: string) {
  const { key } = field;
  if (key === "country") return countryLabel(value);
  if (key === "device") return deviceLabel(value);
  return field.options?.find((option) => String(option.value) === value)?.label ?? value;
}

export function FilterRow({ children }: { children: ReactNode }) {
  return (
    <div className="grid w-full min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-2">
      {children}
    </div>
  );
}

export function FilterOption({
  children,
  checked,
  name,
  onChange,
}: {
  children: ReactNode;
  checked: boolean;
  name?: string;
  onChange: () => void;
}) {
  return (
    <label className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 text-sm">
      {name ? (
        <input
          type="radio"
          name={name}
          className="radio radio-primary radio-xs shrink-0"
          checked={checked}
          onChange={onChange}
        />
      ) : (
        <input
          type="checkbox"
          className="checkbox checkbox-primary checkbox-xs shrink-0"
          checked={checked}
          onChange={onChange}
        />
      )}
      {children}
    </label>
  );
}

type QueryFilters = {
  value?: string;
  fields: SearchQueryField[];
  dimensions: string[];
  suggest: Suggest;
  onChange: (q?: string) => void;
};

type FilterSection = Pick<SearchQueryField, "key" | "label" | "icon"> & {
  summary?: string;
  content: ReactNode;
};

function querySections(query: QueryFilters, terms: string[]): FilterSection[] {
  return query.dimensions.flatMap((key) => {
    const field = query.fields.find((f) => f.key === key);
    if (!field) return [];
    const selection = queryDimension(terms, key);
    return [
      {
        key,
        label: field.label,
        icon: field.icon,
        summary: selection.values.map((v) => displayValue(field, v)).join(", "),
        content: (
          <DimensionOptions
            field={field}
            suggest={query.suggest}
            selection={selection}
            onSelect={query.onChange}
          />
        ),
      },
    ];
  });
}

/** Quick choices stay visible while one dimension is expanded. Table-only filters
 * can use the same popover without a structured query. */
export function FilterMenu({
  label,
  trigger,
  count = 0,
  compact = false,
  children,
  query,
  sections,
  onClear,
}: {
  label: string;
  trigger?: string;
  count?: number;
  compact?: boolean;
  children?: ReactNode;
  sections?: FilterSection[];
  query?: QueryFilters;
  onClear?: () => void;
}) {
  const [expandedKey, setExpandedKey] = useState<string>();
  const panelId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const expanded = useRef<HTMLDivElement>(null);
  // Reveal the options on shorter screens without moving the underlying page.
  useLayoutEffect(() => {
    const panel = menu.current;
    const row = expanded.current;
    if (!panel || !row) return;
    const reveal = () => {
      const bounds = panel.getBoundingClientRect();
      const item = row.getBoundingClientRect();
      const above = item.top - bounds.top - 6;
      const below = item.bottom - bounds.bottom + 6;
      if (above < 0) panel.scrollTop += above;
      else if (below > 0) panel.scrollTop += Math.min(above, below);
    };
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(panel);
    observer.observe(row);
    return () => observer.disconnect();
  }, [expandedKey]);
  const terms = queryTerms(query?.value ?? "");
  const dimensions = query ? querySections(query, terms) : sections;
  const total = count + terms.filter((term) => parseTerm(term)?.field).length;
  return (
    <Popover
      onOpenChange={(open) => {
        if (!open) setExpandedKey(undefined);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`btn gap-1.5 border-base-300 bg-base-100 px-3 font-medium shadow-none aria-expanded:border-primary ${compact ? "btn-sm" : "h-[var(--control-height)]"}`}
          aria-label={label}
        >
          <SlidersHorizontalIcon aria-hidden className="size-4" />
          {trigger ?? tr("筛选")}
          {total > 0 && <span className="badge badge-primary badge-sm tabular-nums">{total}</span>}
          <ChevronDownIcon className="size-3.5 text-base-content/70" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        ref={menu}
        align="start"
        sideOffset={6}
        collisionPadding={12}
        aria-label={label}
        className="w-80 max-w-[calc(100vw-1.5rem)] max-h-[var(--radix-popover-content-available-height)] gap-0 overflow-y-auto overscroll-contain p-0"
      >
        <div className="p-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="font-semibold">{label}</span>
            <button
              type="button"
              className="btn btn-ghost btn-xs text-base-content/70"
              disabled={!onClear}
              onClick={onClear}
            >
              {tr("清除筛选")}
            </button>
          </div>
          {children}
        </div>
        {dimensions && (
          <div className="border-t border-base-300 p-1.5" role="group" aria-label={tr("筛选维度")}>
            {dimensions.map((item) => {
              const { key } = item;
              const open = expandedKey === key;
              const id = panelId + "-" + key;
              return (
                <div
                  key={key}
                  ref={open ? expanded : undefined}
                  className={open ? "rounded-field bg-base-200/65" : undefined}
                >
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={open ? id : undefined}
                    className="group btn btn-ghost min-h-9 h-auto w-full flex-nowrap justify-start gap-2 px-2 py-2 font-normal aria-expanded:font-semibold"
                    onClick={() => setExpandedKey(open ? undefined : key)}
                  >
                    <item.icon aria-hidden className="size-4 shrink-0 text-base-content/70" />
                    <span className="shrink-0">{item.label}</span>
                    <span className="ml-auto min-w-0 truncate text-xs font-normal text-base-content/70">
                      {item.summary}
                    </span>
                    <ChevronRightIcon
                      aria-hidden
                      className="size-3.5 shrink-0 text-base-content/70 motion-safe:transition-transform group-aria-expanded:rotate-90"
                    />
                  </button>
                  {open && (
                    <div id={id} className="px-2 pb-1.5">
                      {item.content}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function DimensionOptions({
  field,
  selection,
  suggest,
  onSelect,
}: {
  field: SearchQueryField;
  selection: ReturnType<typeof queryDimension>;
  suggest: Suggest;
  onSelect: (q?: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [remote, setRemote] = useState<{
    query: string;
    values: SearchQueryOption[];
    failed?: boolean;
  }>();
  const query = search.trim();
  // Updating the local facets after a selection doesn't change the lookup
  // scope. Reuse remote suggestions until the field, range or text changes.
  const load = useEffectEvent((signal: AbortSignal) => suggest(field, query, signal));

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        load(controller.signal)
          .then((values) => {
            if (!controller.signal.aborted) setRemote({ query, values });
          })
          .catch(() => {
            if (!controller.signal.aborted) setRemote({ query, values: [], failed: true });
          });
      },
      query ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [field.key, query, suggest]);
  const results = remote?.query === query ? remote : undefined;
  const options = new Set(
    [...(field.options ?? []), ...(results?.values ?? [])].map((o) => String(o.value)),
  );
  for (const value of selection.values) options.add(value);
  const visible = [...options].filter((value) =>
    (value + " " + displayValue(field, value)).toLowerCase().includes(query.toLowerCase()),
  );
  const title = field.label;
  return (
    <>
      <Input
        className="input-sm bg-base-100"
        leading={<SearchIcon className="size-4 text-base-content/70" aria-hidden />}
        type="search"
        aria-label={tr("搜索{0}", title)}
        placeholder={tr("搜索{0}", title)}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="mt-1 max-h-32 overflow-y-auto">
        {visible.map((value) => (
          <label
            key={value}
            className="flex min-h-8 cursor-pointer items-center gap-2 rounded-field px-2 hover:bg-base-100"
          >
            <input
              type="checkbox"
              className="checkbox checkbox-xs checkbox-primary shrink-0"
              checked={selection.values.includes(value)}
              onChange={() => onSelect(selection.toggle(value))}
            />
            <span className="truncate" title={value}>
              {displayValue(field, value)}
            </span>
          </label>
        ))}
        {!visible.length && (
          <div role="status" className="py-5 text-center text-sm text-base-content/70">
            {!results ? (
              <span className="loading loading-spinner loading-sm" />
            ) : results.failed ? (
              tr("筛选项加载失败")
            ) : (
              tr("没有匹配结果")
            )}
          </div>
        )}
      </div>
    </>
  );
}
