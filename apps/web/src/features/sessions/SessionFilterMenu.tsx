import { platformDimensions } from "@/components/filters/platformFields";
import { tr } from "@/i18n/sessions";
import { FilterMenu, FilterOption } from "@/components/filters/FilterMenu";
import type { SearchQueryField } from "@/components/filters/SearchQueryInput";
import type { SessionFilters } from "@/lib/api/sessions";
import type { useSearchSuggest } from "@/lib/search/useSearchSuggest";
import { joinTerms, queryTerms } from "@/lib/search/query";

const commonSignals = [
  ["errors:>0", tr("含错误")],
  ["api_failures:>0", tr("API 失败")],
  ["slowest_api:>=1s", tr("慢请求 ≥ 1s")],
] as const;
const webSignals = [...commonSignals, ["poor_vitals:>0", tr("体验较差")]] as const;
export function SessionFilterMenu({
  web,
  filters,
  fields,
  suggest,
  onChange,
}: {
  web: boolean;
  filters: SessionFilters;
  fields: SearchQueryField[];
  suggest: ReturnType<typeof useSearchSuggest>;
  onChange: (patch: Partial<SessionFilters>) => void;
}) {
  const terms = queryTerms(filters.q ?? "");
  const replay = filters.signal === "replay";
  const apply = (q?: string) => onChange({ q, page: 1 });
  return (
    <FilterMenu
      label={tr("会话筛选")}
      trigger={replay ? tr("含回放") : undefined}
      count={Number(replay)}
      query={{ value: filters.q, fields, dimensions: platformDimensions, suggest, onChange: apply }}
      onClear={
        filters.q || replay ? () => onChange({ q: undefined, signal: "all", page: 1 }) : undefined
      }
    >
      <div className="grid grid-cols-2 gap-x-2" role="group" aria-label={tr("异常信号")}>
        {(web ? webSignals : commonSignals).map(([term, label]) => {
          const active = terms.includes(term);
          return (
            <FilterOption
              key={term}
              checked={active}
              onChange={() =>
                apply(
                  joinTerms(active ? terms.filter((t) => t !== term) : [...terms, term]) ||
                    undefined,
                )
              }
            >
              {label}
            </FilterOption>
          );
        })}
        {web && (
          <FilterOption
            checked={replay}
            onChange={() => onChange({ signal: replay ? "all" : "replay", page: 1 })}
          >
            {tr("含回放")}
          </FilterOption>
        )}
      </div>
    </FilterMenu>
  );
}
