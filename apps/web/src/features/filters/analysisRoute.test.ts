import { describe, expect, it } from "vitest";
import { isAnalysisRoute } from "./AnalysisContextBar";

describe("isAnalysisRoute", () => {
  it("keeps the time range on named dashboards as well as the bare overview", () => {
    expect(isAnalysisRoute("/projects/p1/overview")).toBe(true);
    expect(isAnalysisRoute("/projects/p1/overview/0190-dashboard")).toBe(true);
    expect(isAnalysisRoute("/projects/p1/overview/a/b")).toBe(false);
    expect(isAnalysisRoute("/settings/project/p1/general")).toBe(false);
  });

  // The status bar's time range and environment controls show only on analysis routes.
  it("treats the API and Resources pages alike", () => {
    for (const path of ["apis", "resources"]) {
      expect(isAnalysisRoute(`/projects/p1/${path}`)).toBe(true);
      expect(isAnalysisRoute(`/${path}`)).toBe(true);
    }
    expect(isAnalysisRoute("/projects/p1/resources/extra")).toBe(false);
  });
});
