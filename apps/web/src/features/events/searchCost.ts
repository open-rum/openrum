import { tr } from "@/i18n/events";
import type { BehaviorDimension } from "@/lib/api/analytics";
import { HTTPError } from "@/lib/auth/session";
import { queryTerms } from "@/lib/search/query";
import { parseTerm } from "@/lib/search/terms";

/**
 * The split that lets a one-condition search read the rollup instead of raw events: the
 * condition's own country, device, browser or property, when it is "is" or "one of".
 */
export function rollupSplit(
  q?: string,
): { dimension: BehaviorDimension; label: string } | undefined {
  const terms = queryTerms(q ?? "");
  const term = terms.length === 1 ? parseTerm(terms[0]!) : undefined;
  if (!term || term.negated || (term.operator !== "eq" && term.operator !== "in")) return undefined;
  const labels: Record<string, string> = {
    country: tr("按国家"),
    device: tr("按设备"),
    browser: tr("按浏览器"),
  };
  if (labels[term.field])
    return { dimension: term.field as BehaviorDimension, label: tr("{0}拆分", labels[term.field]) };
  const property = term.field.startsWith("attributes.") ? term.field.slice(11) : "";
  return property
    ? { dimension: `property:${property}`, label: tr("按属性 {0} 拆分", property) }
    : undefined;
}

/** The server refused the query because it exceeded a processing limit. */
export function tooExpensive(error: unknown) {
  return error instanceof HTTPError && error.code === "QUERY_TOO_EXPENSIVE";
}
