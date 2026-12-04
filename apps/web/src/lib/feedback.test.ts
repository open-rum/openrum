import { expect, it } from "vitest";
import { buildFeedbackIssueUrl, collectSafeEnvironment } from "./feedback";

it("summarizes a safe environment without instance or account data", () => {
  const environment = collectSafeEnvironment(
    "v0.1.4-0.20261127101438-53432dde99d9+dirty",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  );
  expect(environment.versionLabel).toBe("v0.1.4");
  expect(environment.browserLabel).toBe("Chrome 120 on macOS");
  expect(environment.summary).toBe("OpenRUM v0.1.4; Chrome 120 on macOS");
  expect(environment.summary).not.toMatch(/http|localhost|project|email/i);
});

it("builds a bug issue URL with the form template and optional fields", () => {
  const url = new URL(
    buildFeedbackIssueUrl({
      kind: "bug",
      title: "Ingest returns 429 unexpectedly",
      detail: "Steps to reproduce…",
      includeEnvironment: true,
      environment: {
        versionLabel: "v0.1.4",
        browserLabel: "Firefox 121 on Linux",
        summary: "OpenRUM v0.1.4; Firefox 121 on Linux",
      },
    }),
  );
  expect(url.origin + url.pathname).toBe("https://github.com/open-rum/openrum/issues/new");
  expect(url.searchParams.get("template")).toBe("bug_report.yml");
  expect(url.searchParams.get("labels")).toBe("bug");
  expect(url.searchParams.get("title")).toBe("Ingest returns 429 unexpectedly");
  expect(url.searchParams.get("description")).toBe("Steps to reproduce…");
  expect(url.searchParams.get("environment")).toBe("OpenRUM v0.1.4; Firefox 121 on Linux");
});

it("builds a feature request URL and can omit environment details", () => {
  const url = new URL(
    buildFeedbackIssueUrl({
      kind: "feature",
      detail: "Add Slack alert channel",
      includeEnvironment: false,
    }),
  );
  expect(url.searchParams.get("template")).toBe("feature_request.yml");
  expect(url.searchParams.get("labels")).toBe("enhancement");
  expect(url.searchParams.get("proposal")).toBe("Add Slack alert channel");
  expect(url.searchParams.has("environment")).toBe(false);
});
