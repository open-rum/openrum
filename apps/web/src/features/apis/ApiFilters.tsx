import { FilterMenu, FilterOption, FilterRow } from "@/components/filters/FilterMenu";
import { routeLabel } from "@/components/filters/platformFields";
import { queryDimension } from "@/components/filters/filterQuery";
import { queryTerms } from "@/lib/search/query";
import { isNativeSDKPlatform, type SDKPlatform } from "@/lib/api/projects";
import { tr } from "@/i18n/network";
import { CodeXmlIcon, LinkIcon, PackageIcon, RouteIcon } from "lucide-react";
import {
  SearchQueryInput,
  type SearchQueryError,
  type SearchQueryField,
} from "@/components/filters/SearchQueryInput";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  apiMethods,
  apiSortLabels,
  apiSorts,
  type APIFilters,
  type APISort,
  type APIsResponse,
} from "@/lib/api/apis";
import { useSearchSuggest } from "@/lib/search/useSearchSuggest";

type Facets = APIsResponse["facets"];

/** The API list's search and sort. The search holds every condition as text in `q`. */
export function ApiFilterBar({
  filters,
  sdkPlatform,
  endpoints,
  facets,
  error,
  onChange,
}: {
  filters: APIFilters;
  sdkPlatform?: SDKPlatform;
  endpoints?: APIsResponse["endpoints"];
  facets?: Facets;
  /** Why the server refused the search, if it did. */
  error?: SearchQueryError;
  onChange: (patch: Partial<APIFilters>) => void;
}) {
  const suggest = useSearchSuggest({
    projectId: filters.projectId,
    dataset: "apis",
    from: filters.from,
    to: filters.to,
    environment: filters.environment,
  });
  const fields = apiFields(facets, sdkPlatform, endpoints);
  const methods = queryDimension(queryTerms(filters.q ?? ""), "method");
  const apply = (q?: string) => onChange({ q });
  return (
    <FilterRow>
      <FilterMenu
        label={tr("接口筛选")}
        onClear={filters.q ? () => apply() : undefined}
        query={{
          value: filters.q,
          fields,
          dimensions: ["endpoint", "release", "route"],
          suggest,
          onChange: apply,
        }}
      >
        <div role="group" aria-label={tr("HTTP 方法")} className="grid grid-cols-3 gap-x-2">
          {apiMethods.map((method) => (
            <FilterOption
              key={method}
              checked={methods.values.includes(method)}
              onChange={() => apply(methods.toggle(method))}
            >
              {method}
            </FilterOption>
          ))}
        </div>
      </FilterMenu>
      <SearchQueryInput
        ariaLabel={tr("搜索 API")}
        placeholder={tr("搜索接口地址、方法、版本或页面路由")}
        value={filters.q ?? ""}
        onSubmit={apply}
        fields={fields}
        suggest={suggest}
        recentKey={isNativeSDKPlatform(sdkPlatform) ? "apis-" + sdkPlatform : "apis"}
        freeTextLabel={tr("接口地址")}
        error={error}
        shortcuts={[
          { label: "GET", term: "method:GET", replaces: ({ field }) => field === "method" },
          { label: "POST", term: "method:POST", replaces: ({ field }) => field === "method" },
          {
            label: tr("写操作"),
            term: "method:[POST,PUT,PATCH,DELETE]",
            replaces: ({ field }) => field === "method",
          },
        ]}
      />
    </FilterRow>
  );
}

export function ApiSortSelect({
  value,
  onChange,
}: {
  value: APISort;
  onChange: (sort: APISort) => void;
}) {
  return (
    <Select value={value} onValueChange={(sort) => onChange(sort as APISort)}>
      <SelectTrigger size="sm" aria-label={tr("API 排序")} className="api-sort-trigger max-w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {apiSorts.map((sort) => (
          <SelectItem key={sort} value={sort}>
            {apiSortLabels[sort]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function apiFields(
  facets?: Facets,
  sdkPlatform?: SDKPlatform,
  endpoints?: APIsResponse["endpoints"],
): SearchQueryField[] {
  const facetOptions = (source?: { value: string; requests: number }[]) =>
    (source ?? [])
      .filter((option) => option.value)
      .map((option) => ({
        value: option.value,
        label: option.value,
        count: option.requests,
        countLabel: tr("个请求"),
      }));
  const observedMethods = new Set(facets?.methods.map((facet) => facet.value));
  return [
    {
      key: "endpoint",
      type: "text",
      label: tr("接口地址"),
      hint: tr("标准化后的接口地址，*pay* 表示包含"),
      aliases: ["url", tr("接口")],
      icon: LinkIcon,
      options: [...new Set(endpoints?.map((e) => e.url))].map((value) => ({ label: value, value })),
    },
    {
      key: "method",
      type: "enum",
      label: tr("HTTP 方法"),
      hint: tr("GET、POST、PUT、PATCH、DELETE 等"),
      icon: CodeXmlIcon,
      options: apiMethods
        .filter((method) => !facets || observedMethods.has(method))
        .map((method) => ({
          value: method,
          label: method,
          count: facets?.methods.find((facet) => facet.value === method)?.requests,
          countLabel: tr("个请求"),
        })),
    },
    {
      key: "release",
      type: "text",
      label: tr("版本"),
      hint: tr("按 Release 定位接口回归"),
      icon: PackageIcon,
      options: facetOptions(facets?.releases),
    },
    {
      key: "route",
      type: "text",
      label: routeLabel(sdkPlatform),
      hint: tr("发起请求的页面"),
      icon: RouteIcon,
      options: facetOptions(facets?.routes),
    },
  ];
}
