import { tr } from "@/i18n";
import { devMockMode } from "@/demo/mode";
import type { NotificationChannel } from "@/lib/api/alerts";
import type { ConnectionStatus } from "@/lib/api/client";
import type { Release, SourceMapStatus } from "@/lib/api/releases";
import type { AdminAuthProvider, AuthMethod } from "@/lib/auth/providers";

export type IntegrationState =
  | "connected"
  | "enabled"
  | "waiting"
  | "disabled"
  | "unconfigured"
  | "unknown"
  | "unavailable"
  | "preview"
  | "empty"
  | "incomplete"
  | "ready";

export const ACCESS_TOKEN_PLACEHOLDER = "<YOUR_ACCESS_TOKEN>";

export function mcpEndpoint(origin: string) {
  if (import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode))
    return "https://openrum.example.com/mcp";
  return `${origin.replace(/\/+$/, "")}/mcp`;
}

/** The Claude Code command that adds this instance's MCP endpoint. */
export function claudeCodeMCPCommand(origin: string, secret = ACCESS_TOKEN_PLACEHOLDER) {
  return `claude mcp add --transport http openrum ${mcpEndpoint(origin)} \\\n  --header "Authorization: Bearer ${secret}"`;
}

/** The `.cursor/mcp.json` entry for this instance's MCP endpoint. */
export function cursorMCPConfig(origin: string, secret = ACCESS_TOKEN_PLACEHOLDER) {
  return JSON.stringify(
    {
      mcpServers: {
        openrum: { url: mcpEndpoint(origin), headers: { Authorization: `Bearer ${secret}` } },
      },
    },
    null,
    2,
  );
}

/** Connected once the SDK or an event has been seen; unknown when the server cannot say. */
export function sdkConnectionState(status: ConnectionStatus | undefined): IntegrationState {
  if (!status) return "unknown";
  if ((status.sdkConnected ?? status.lastSdkSeenAt) || status.lastEventReceivedAt)
    return "connected";
  return "waiting";
}

/** A successful empty release list is distinct from a failed lookup. */
export function artifactState(
  status: SourceMapStatus | undefined,
  latest: Pick<Release, "artifactCount" | "readyCount"> | null | undefined,
): IntegrationState {
  if (!status) return "unknown";
  if (status.storage === "not_configured") return "unconfigured";
  if (status.storage === "unavailable") return "unavailable";
  if (latest === undefined) return "unknown";
  if (!latest?.artifactCount) return "empty";
  return latest.readyCount === latest.artifactCount ? "ready" : "incomplete";
}

export function summarizeChannels(channels: NotificationChannel[]) {
  const counts = new Map<NotificationChannel["kind"], { total: number; enabled: number }>();
  for (const channel of channels) {
    const count = counts.get(channel.kind) ?? { total: 0, enabled: 0 };
    count.total++;
    if (channel.enabled) count.enabled++;
    counts.set(channel.kind, count);
  }
  const state: IntegrationState = channels.some((channel) => channel.enabled)
    ? "enabled"
    : channels.length
      ? "disabled"
      : "unconfigured";
  return { counts, state };
}

export const authProviderKinds: Array<{ kind: AuthMethod["kind"]; label: string }> = [
  { kind: "feishu", label: tr("飞书") },
  { kind: "dingtalk", label: tr("钉钉") },
  { kind: "wecom", label: tr("企业微信") },
  { kind: "google", label: "Google" },
  { kind: "github", label: "GitHub" },
  { kind: "oidc", label: "OIDC" },
  { kind: "ldap", label: "LDAP" },
];

export type AuthProviderSummary = {
  kind: AuthMethod["kind"];
  label: string;
  state: IntegrationState;
  /** Enabled providers of this kind; OIDC may have several. */
  enabled: number;
};

/** One entry per sign-in kind: enabled when any provider of the kind is on. */
export function summarizeAuthProviders(providers: AdminAuthProvider[]): AuthProviderSummary[] {
  return authProviderKinds.map(({ kind, label }) => {
    const ofKind = providers.filter((provider) => provider.kind === kind);
    const enabled = ofKind.filter((provider) => provider.enabled).length;
    return {
      kind,
      label,
      enabled,
      state:
        enabled > 0
          ? "enabled"
          : ofKind.some((provider) => provider.configured)
            ? "disabled"
            : "unconfigured",
    };
  });
}
