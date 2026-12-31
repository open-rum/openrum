import { locale } from "@/i18n";
import { tr } from "@/i18n/issues";
import { countryLabel, deviceLabel } from "@/features/filters/dimensionLabels";

import type { IssueFilters } from "@/lib/api/issues";
import { parseTerm, splitQuery, MAX_SEARCH_TERMS } from "@/lib/search/terms";

/** Issue dimensions a tag value can narrow the investigation to. */
type DirectKey = "release" | "browser" | "deviceType" | "country" | "route";
type SearchKey =
  | "os"
  | "dist"
  | "browser.version"
  | "attributes.device.model"
  | "attributes.device.network_type"
  | `attributes.tag.${string}`;
export type TagFilterKey = DirectKey | SearchKey;

const tagFilterTitles: Record<DirectKey, string> = {
  route: tr("路由"),
  release: tr("版本"),
  browser: tr("浏览器"),
  deviceType: tr("设备"),
  country: tr("国家 / 地区"),
};

export function tagValueLabel(key: TagFilterKey | null, value: string) {
  if (!value) return tr("未知");
  if (key === "country") return countryLabel(value);
  if (key === "deviceType") return deviceLabel(value);
  return value;
}

export function isSearchTag(field: string): field is SearchKey {
  return (
    field === "os" ||
    field === "dist" ||
    field === "browser.version" ||
    field === "attributes.device.model" ||
    field === "attributes.device.network_type" ||
    field.startsWith("attributes.tag.")
  );
}

export function tagTitle(key: TagFilterKey) {
  if (!isSearchTag(key)) return tagFilterTitles[key];
  if (key === "os") return tr("操作系统");
  if (key === "dist") return tr("构建 (Dist)");
  if (key === "browser.version") return tr("浏览器版本");
  if (key === "attributes.device.model") return tr("机型");
  if (key === "attributes.device.network_type") return tr("网络类型");
  if (key === "attributes.tag.wx.version") return locale === "zh" ? "微信版本" : "WeChat version";
  if (key === "attributes.tag.wx.library") return locale === "zh" ? "基础库版本" : "Base library";
  if (key === "attributes.tag.wx.scene") return locale === "zh" ? "访问场景值" : "Entry scene code";
  return key.slice("attributes.tag.".length);
}

export function activeTags(filters: IssueFilters) {
  const tags = new Map<TagFilterKey, string>();
  for (const key of Object.keys(tagFilterTitles) as DirectKey[]) {
    if (filters[key]) tags.set(key, filters[key]);
  }
  for (const raw of splitQuery(filters.q ?? "")) {
    const term = parseTerm(raw);
    if (term && !term.negated && term.operator === "eq" && isSearchTag(term.field))
      tags.set(term.field, term.values[0]);
  }
  return tags;
}

// Keep unrelated search expressions verbatim, including quoted values.
export function tagPatch(
  filters: IssueFilters,
  key: TagFilterKey,
  value?: string,
): Partial<IssueFilters> | null {
  if (!isSearchTag(key)) return { [key]: value };
  const terms = splitQuery(filters.q ?? "").filter((raw) => {
    const term = parseTerm(raw);
    return !(term?.field === key && !term.negated && term.operator === "eq");
  });
  if (value) {
    if (
      !/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(key) ||
      new TextEncoder().encode(value).length > 512 ||
      Array.from(value).some((char) => char.charCodeAt(0) < 32)
    )
      return null;
    terms.push(`${key}:${JSON.stringify(value)}`);
  }
  const q = terms.join(" ");
  if (terms.length > MAX_SEARCH_TERMS || new TextEncoder().encode(q).length > 1024) return null;
  return { q: q || undefined };
}
