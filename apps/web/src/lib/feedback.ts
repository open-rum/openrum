import { formatDisplayVersion } from "@/lib/api/version";

export type FeedbackKind = "bug" | "feature";

export type FeedbackEnvironment = {
  versionLabel: string;
  browserLabel: string;
  summary: string;
};

const feedbackRepoIssuesNew = "https://github.com/open-rum/openrum/issues/new";
const maxFieldLength = 4_000;

const feedbackTemplates = {
  bug: { template: "bug_report.yml", label: "bug", detailField: "description" },
  feature: { template: "feature_request.yml", label: "enhancement", detailField: "proposal" },
} as const;

export function collectSafeEnvironment(
  currentVersion?: string,
  userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "",
): FeedbackEnvironment {
  const versionLabel = currentVersion?.trim() ? formatDisplayVersion(currentVersion) : "unknown";
  const browserLabel = summarizeUserAgent(userAgent) || "unknown";
  return {
    versionLabel,
    browserLabel,
    summary: `OpenRUM ${versionLabel}; ${browserLabel}`,
  };
}

export function buildFeedbackIssueUrl(input: {
  kind: FeedbackKind;
  title?: string;
  detail?: string;
  includeEnvironment?: boolean;
  environment?: FeedbackEnvironment;
}): string {
  const template = feedbackTemplates[input.kind];
  const params = new URLSearchParams();
  params.set("template", template.template);
  params.set("labels", template.label);

  const title = input.title?.trim();
  if (title) params.set("title", title.slice(0, 200));

  const detail = truncateField(input.detail?.trim() ?? "");
  if (detail) params.set(template.detailField, detail);

  if (input.includeEnvironment !== false) {
    const environment = input.environment?.summary.trim() || collectSafeEnvironment().summary;
    params.set("environment", truncateField(environment));
  }

  return `${feedbackRepoIssuesNew}?${params.toString()}`;
}

function truncateField(value: string): string {
  if (value.length <= maxFieldLength) return value;
  return `${value.slice(0, maxFieldLength - 1)}…`;
}

function summarizeUserAgent(userAgent: string): string {
  const ua = userAgent.trim();
  if (!ua) return "";

  const browser =
    matchBrowser(ua, /Edg\/([\d.]+)/, "Edge") ??
    matchBrowser(ua, /Chrome\/([\d.]+)/, "Chrome") ??
    matchBrowser(ua, /Firefox\/([\d.]+)/, "Firefox") ??
    matchBrowser(ua, /Version\/([\d.]+).*Safari\//, "Safari") ??
    "Browser";

  const os = /Windows NT/i.test(ua)
    ? "Windows"
    : /Mac OS X|Macintosh/i.test(ua)
      ? "macOS"
      : /Android/i.test(ua)
        ? "Android"
        : /iPhone|iPad|iPod/i.test(ua)
          ? "iOS"
          : /Linux/i.test(ua)
            ? "Linux"
            : "Unknown OS";

  return `${browser} on ${os}`;
}

function matchBrowser(userAgent: string, pattern: RegExp, name: string): string | null {
  const match = pattern.exec(userAgent);
  if (!match) return null;
  const major = match[1]?.split(".")[0];
  return major ? `${name} ${major}` : name;
}
