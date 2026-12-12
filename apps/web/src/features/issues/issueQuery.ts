import { tr } from "@/i18n/issues";
import { equalsTerm } from "@/lib/search/legacy";
import { joinTerms, queryTerms } from "@/lib/search/query";
import { parseTerm } from "@/lib/search/terms";

export type IssueStatusTab = "unresolved" | "regressed" | "resolved" | "ignored" | "all";

export const ISSUE_STATUS_TABS: ReadonlyArray<{ value: IssueStatusTab; label: string }> = [
  { value: "unresolved", label: tr("待处理") },
  { value: "regressed", label: tr("已回归") },
  { value: "resolved", label: tr("已解决") },
  { value: "ignored", label: tr("已忽略") },
  { value: "all", label: tr("全部") },
];

const STATUS_VALUES = new Set<Exclude<IssueStatusTab, "all">>([
  "unresolved",
  "regressed",
  "resolved",
  "ignored",
]);

type StatusKind = Exclude<IssueStatusTab, "all">;

function parseStatusTerm(
  raw: string,
): { kind: "simple"; value: StatusKind } | { kind: "complex" } | undefined {
  const parsed = parseTerm(raw);
  if (!parsed) return undefined;
  const field = parsed.field.toLowerCase();
  if (field !== "is" && field !== "status") return undefined;
  const statusValues = parsed.values.filter((v) =>
    STATUS_VALUES.has(v.toLowerCase() as StatusKind),
  );
  if (!statusValues.length) return undefined;
  if (parsed.negated || parsed.operator !== "eq" || parsed.values.length !== 1) {
    return { kind: "complex" };
  }
  return { kind: "simple", value: statusValues[0].toLowerCase() as StatusKind };
}

/**
 * Reads the active status tab from `q` (`all` when no status condition is present,
 * or `undefined` when the query uses negated/compound/OR status expressions).
 */
export function readStatusFromQuery(q: string | undefined): IssueStatusTab | undefined {
  if (!q) return "all";
  let found: StatusKind | undefined;
  for (const raw of queryTerms(q)) {
    if (raw.toUpperCase() === "OR") return undefined;
    const status = parseStatusTerm(raw);
    if (!status) continue;
    if (status.kind === "complex") return undefined;
    if (found && found !== status.value) return undefined;
    found = status.value;
  }
  return found ?? "all";
}

/** Replaces any existing status filter in `q` while preserving all other conditions. */
export function withStatusInQuery(q: string | undefined, status: IssueStatusTab): string {
  const remaining = queryTerms(q ?? "").filter((raw) => !parseStatusTerm(raw));
  if (status === "all") return joinTerms(remaining);
  return joinTerms([`is:${status}`, ...remaining]);
}

export type OverviewDimensionField = "error.type" | "route" | "country";

const FIELD_ALIASES: Record<OverviewDimensionField, Set<string>> = {
  "error.type": new Set(["error.type", "errortype", "type", "exception"]),
  route: new Set(["route", "page"]),
  country: new Set(["country"]),
};

function matchesField(raw: string, field: OverviewDimensionField): string | undefined {
  const parsed = parseTerm(raw);
  if (!parsed || parsed.negated || parsed.operator !== "eq" || parsed.values.length !== 1) {
    return undefined;
  }
  if (!FIELD_ALIASES[field].has(parsed.field.toLowerCase())) return undefined;
  return parsed.values[0];
}

/** Returns the active equality value for an overview breakdown field in `q`, if any. */
export function activeDimensionInQuery(
  q: string | undefined,
  field: OverviewDimensionField,
): string | undefined {
  if (!q) return undefined;
  for (const raw of queryTerms(q)) {
    const value = matchesField(raw, field);
    if (value !== undefined) return value;
  }
  return undefined;
}

/** Toggles an overview breakdown filter (`error.type`, `route`, `country`) inside `q`. */
export function toggleDimensionInQuery(
  q: string | undefined,
  field: OverviewDimensionField,
  value: string,
): string {
  const terms = queryTerms(q ?? "");
  const alreadyActive = terms.some((raw) => matchesField(raw, field) === value);
  const withoutField = terms.filter((raw) => matchesField(raw, field) === undefined);
  if (alreadyActive) return joinTerms(withoutField);
  return joinTerms([...withoutField, equalsTerm(field, value)]);
}
