import { joinTerms } from "@/lib/search/query";
import { formatTerm, parseTerm } from "@/lib/search/terms";

// Only edit an explicit positive choice. Leave exclusions, wildcard searches and
// independent conditions (including quoted text) as the user wrote them.
export function queryDimension(terms: string[], field: string) {
  const index = terms.findIndex((raw) => {
    const term = parseTerm(raw);
    if (!term || term.negated || !["eq", "in"].includes(term.operator)) return false;
    return (
      term.field === field ||
      (field === "route" && term.field === "page") ||
      (field === "device" && term.field === "deviceType") ||
      (field === "error.type" && (term.field === "type" || term.field === "errorType")) ||
      (field === "endpoint" && term.field === "url")
    );
  });
  const values = index < 0 ? [] : parseTerm(terms[index]!)!.values;
  return {
    values,
    toggle(value: string) {
      const next = values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
      const updated = [...terms];
      if (!next.length) updated.splice(index, 1);
      else
        updated[index < 0 ? updated.length : index] = formatTerm({
          field,
          negated: false,
          operator: next.length === 1 ? "eq" : "in",
          values: next,
        });
      return joinTerms(updated) || undefined;
    },
  };
}
