import { appBase } from "@/lib/appBase";
import type { Saved } from "./storage";
export type DirectoryView = "all" | "configured" | "reports";
export function directoryView(): DirectoryView {
  const value = new URLSearchParams(window.location.search).get("view");
  return value === "configured" || value === "reports" ? value : "all";
}
function shared() {
  const q = new URLSearchParams(window.location.search);
  const params = new URLSearchParams();
  for (const k of ["from", "to", "timePreset", "environment", "lang"]) {
    const v = q.get(k);
    if (v) params.set(k, v);
  }
  return params;
}
export function directoryLink(project: string, view = directoryView()) {
  const params = shared();
  if (view !== "all") params.set("view", view);
  return (
    appBase +
    "projects/" +
    encodeURIComponent(project) +
    "/events" +
    (params.size ? "?" + params : "")
  );
}
export function analysisLink(
  project: string,
  kind: string,
  name: string,
  id?: string,
  view = directoryView(),
) {
  const params = shared();
  params.set("eventKind", kind);
  params.set("eventName", name);
  if (id) params.set("report", id);
  if (view !== "all") params.set("view", view);
  return appBase + "projects/" + encodeURIComponent(project) + "/events/analysis?" + params;
}
export function forEvent(items: Saved[], kind: string, name: string) {
  return items
    .filter((s) => s.report.kind === kind && s.report.event === name)
    .sort((a, b) => Number(b.favorite) - Number(a.favorite));
}
