import { z } from "zod";
import { newReport, isMetric, type Report } from "./eventReport";
import { demo } from "./reportLabels";
import { reportSchema, type Saved } from "./storage";

const draftSchema = z.object({
  report: reportSchema,
  setup: z.boolean(),
  revision: z.number().optional(),
});

export function analysisSession(scope: string, kind: string, name: string) {
  const key = "openrum.analysis.v1." + JSON.stringify([demo, scope, kind, name]);
  const draftKey = (id: string) => key + ".draft." + id;

  // Only the last opened ID survives the tab. Drafts contain filters and never
  // leave this tab or update a personal/shared report without an explicit save.
  function remember(id: string) {
    try {
      if (id) localStorage.setItem(key, id);
    } catch {
      // Storage may be unavailable in a restricted browser.
    }
  }
  function store(base: Saved | undefined, report: Report, setup: boolean) {
    const id = base?.id ?? "";
    try {
      sessionStorage.setItem(
        draftKey(id),
        JSON.stringify({ report, setup, revision: base?.revision }),
      );
      sessionStorage.setItem(key, id);
      return true;
    } catch {
      return false;
    }
  }
  function clear(id: string) {
    try {
      sessionStorage.removeItem(draftKey(id));
      if (sessionStorage.getItem(key) === id) sessionStorage.removeItem(key);
    } catch {
      // Nothing to clear if storage is blocked.
    }
  }
  function restore(id: string, related: Saved[]) {
    try {
      const base = related.find((item) => item.id === id);
      if (id && !base) return;
      const raw = sessionStorage.getItem(draftKey(id));
      if (!raw) return;
      const draft = draftSchema.parse(JSON.parse(raw));
      const { report, setup } = draft;
      if (report.event !== name || report.kind !== kind || draft.revision !== base?.revision)
        return;
      if (!setup && (!report.rank || !report.fields.some((f) => !isMetric(f.id)))) return;
      return { base, report, setup, dirty: true };
    } catch {
      return;
    }
  }
  function start(params: URLSearchParams, related: Saved[]) {
    const blank = newReport(kind, name);
    const fresh = { base: undefined, report: blank, setup: false, dirty: false };
    if (params.get("new") === "1") return fresh;
    const explicit = params.get("report");
    if (!explicit && params.get("eventKind") === kind && params.get("eventName") === name) {
      const dimension = params.get("detailGroup") ?? "";
      const group = /^(country|device|browser|source|property:[a-zA-Z][a-zA-Z0-9_.-]{0,63})$/.test(
        dimension,
      )
        ? demo
          ? dimension.replace(/^property:/, "")
          : dimension
        : "";
      const filters = Object.fromEntries(
        Array.from(params)
          .filter(([key, value]) => key.startsWith("detailAttr.") && key.length > 11 && value)
          .slice(0, 12)
          .map(([key, value]) => [(demo ? "" : "property:") + key.slice(11), value]),
      );
      if (group || Object.keys(filters).length) {
        if (group) {
          blank.fields = [{ id: group }, ...blank.fields.filter((f) => isMetric(f.id))];
          blank.rank = group;
        }
        blank.filters = filters;
        return { ...fresh, setup: false, dirty: true };
      }
    }
    let recent: string | null = null;
    try {
      const active = sessionStorage.getItem(key);
      if (!explicit && active !== null) {
        const draft = restore(active, related);
        if (draft) return draft;
      }
      recent = localStorage.getItem(key);
    } catch {
      // Fall back to the favorite or the first available report.
    }
    const last = related.find((s) => s.id === recent);
    const base = explicit
      ? related.find((s) => s.id === explicit)
      : last?.favorite
        ? last
        : (related.find((s) => s.favorite) ?? last ?? related[0]);
    if (!base) return fresh;
    return restore(base.id, related) ?? { base, report: base.report, setup: false, dirty: false };
  }
  return { start, store, remember, clear, restore };
}
