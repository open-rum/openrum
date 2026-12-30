import { describe, expect, it, vi } from "vitest";
import { projectSwitchDestination } from "./projectSwitchDestination";

vi.mock("@/lib/appBase", () => ({ appBase: "/playground/" }));

describe("project switching context", () => {
  it("retains the active page under the Playground base without duplicating the prefix", () => {
    expect(
      projectSwitchDestination(
        "next",
        "/playground/projects/current/sessions/detail",
        "?timePreset=24h&event=old",
      ),
    ).toEqual({ to: "/projects/next/sessions", search: { timePreset: "24h" } });
  });

  it("keeps shared context and resets detail IDs and page-specific filters", () => {
    expect(
      projectSwitchDestination(
        "next",
        "/projects/current/sessions/secret-session",
        "?from=start&to=end&environment=staging&timePreset=7d&q=user&preview=secret-session&cursor=next",
      ),
    ).toEqual({
      to: "/projects/next/sessions",
      search: { from: "start", to: "end", environment: "staging", timePreset: "7d" },
    });
    expect(
      projectSwitchDestination(
        "next",
        "/projects/current/analytics/funnels",
        "?environment=production",
      ),
    ).toEqual({
      to: "/projects/next/analytics/funnels",
      search: { environment: "production" },
    });
  });
  it("keeps the Resources page and its shared range, but not the selected resource", () => {
    expect(
      projectSwitchDestination(
        "next",
        "/projects/current/resources",
        "?timePreset=1h&environment=staging&url=https%3A%2F%2Fcdn.example%2Fa.js&selectedType=script",
      ),
    ).toEqual({
      to: "/projects/next/resources",
      search: { timePreset: "1h", environment: "staging" },
    });
  });
  it("keeps supported settings pages and falls back to the overview elsewhere", () => {
    expect(projectSwitchDestination("next", "/projects/current/alerts", "?rule=old-rule")).toEqual({
      to: "/projects/next/alerts",
      search: {},
    });
    expect(
      projectSwitchDestination("next", "/settings/project/current/api-capture", "?q=secret"),
    ).toEqual({ to: "/settings/project/next/api-capture", search: {} });
    expect(projectSwitchDestination("next", "/settings/account", "")).toEqual({
      to: "/projects/next/overview",
      search: {},
    });
  });
});
