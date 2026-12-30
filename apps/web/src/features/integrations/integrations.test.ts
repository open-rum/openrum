import { describe, expect, it } from "vitest";
import type { NotificationChannel } from "@/lib/api/alerts";
import type { AdminAuthProvider } from "@/lib/auth/providers";
import {
  claudeCodeMCPCommand,
  cursorMCPConfig,
  mcpEndpoint,
  sdkConnectionState,
  artifactState,
  summarizeAuthProviders,
  summarizeChannels,
} from "./integrations";

describe("MCP snippets", () => {
  it("builds the endpoint from the current origin", () => {
    expect(mcpEndpoint("https://rum.example.com/")).toBe("https://rum.example.com/mcp");
  });

  it("fills the origin and a token placeholder into both clients' configuration", () => {
    expect(claudeCodeMCPCommand("https://rum.example.com")).toBe(
      'claude mcp add --transport http openrum https://rum.example.com/mcp \\\n  --header "Authorization: Bearer <YOUR_ACCESS_TOKEN>"',
    );
    expect(JSON.parse(cursorMCPConfig("https://rum.example.com", "orpat_1"))).toEqual({
      mcpServers: {
        openrum: {
          url: "https://rum.example.com/mcp",
          headers: { Authorization: "Bearer orpat_1" },
        },
      },
    });
  });
});

describe("SDK and debug file state", () => {
  const status = {
    keyConfigured: true,
    lastSdkSeenAt: null,
    lastEventReceivedAt: null,
    lastEventQueryableAt: null,
    lastRejectReason: null,
    lastRejectAt: null,
  };

  it("is connected once the SDK or an event was seen", () => {
    expect(sdkConnectionState(undefined)).toBe("unknown");
    expect(sdkConnectionState({ ...status, sdkConnected: false })).toBe("waiting");
    expect(sdkConnectionState({ ...status, sdkConnected: true })).toBe("connected");
    expect(sdkConnectionState({ ...status, lastSdkSeenAt: "2026-12-01T00:00:00Z" })).toBe(
      "connected",
    );
    // Older servers omit sdkConnected; a received event still counts.
    expect(sdkConnectionState({ ...status, lastEventReceivedAt: "2026-12-01T00:00:00Z" })).toBe(
      "connected",
    );
  });

  it("separates missing storage from storage without releases", () => {
    const ready = {
      storage: "ready",
      maxArtifactBytes: 1,
      remapWindowDays: 7,
      deleteAllowed: true,
    } as const;
    const complete = { artifactCount: 2, readyCount: 2 };
    expect(artifactState(undefined, complete)).toBe("unknown");
    expect(artifactState({ ...ready, storage: "not_configured" }, complete)).toBe("unconfigured");
    expect(artifactState({ ...ready, storage: "unavailable" }, complete)).toBe("unavailable");
    expect(artifactState(ready, undefined)).toBe("unknown");
    expect(artifactState(ready, null)).toBe("empty");
    expect(artifactState(ready, { artifactCount: 0, readyCount: 0 })).toBe("empty");
    expect(artifactState(ready, { artifactCount: 2, readyCount: 1 })).toBe("incomplete");
    expect(artifactState(ready, complete)).toBe("ready");
  });
});

describe("summaries", () => {
  const channel = (kind: NotificationChannel["kind"], enabled: boolean): NotificationChannel => ({
    id: `${kind}-${String(enabled)}`,
    organizationId: "o1",
    name: kind,
    kind,
    enabled,
    ruleCount: 0,
    createdAt: "2026-12-01T00:00:00Z",
  });

  it("counts enabled channels across all configured kinds", () => {
    const summary = summarizeChannels([
      channel("feishu", true),
      channel("feishu", false),
      channel("webhook", false),
      channel("smtp", true),
    ]);
    expect(summary.counts.get("feishu")).toEqual({ total: 2, enabled: 1 });
    expect(summary.counts.get("webhook")).toEqual({ total: 1, enabled: 0 });
    expect(summary.counts.get("smtp")).toEqual({ total: 1, enabled: 1 });
    expect(summarizeChannels([channel("slack", true)]).state).toBe("enabled");
    expect(summarizeChannels([channel("dingtalk", false)]).state).toBe("disabled");
    expect(summarizeChannels([]).state).toBe("unconfigured");
  });

  it("lists every sign-in kind with its state", () => {
    const provider = (
      kind: AdminAuthProvider["kind"],
      enabled: boolean,
      configured = true,
    ): AdminAuthProvider => ({
      id: `${kind}-${String(enabled)}`,
      kind,
      label: kind,
      enabled,
      configured,
      version: 1,
      settings: {},
    });
    const summary = summarizeAuthProviders([
      provider("oidc", true),
      provider("oidc", true),
      provider("github", false),
      provider("google", false, false),
    ]);
    expect(summary.map((entry) => entry.kind)).toEqual([
      "feishu",
      "dingtalk",
      "wecom",
      "google",
      "github",
      "oidc",
      "ldap",
    ]);
    const byKind = Object.fromEntries(summary.map((entry) => [entry.kind, entry]));
    expect(byKind.oidc).toMatchObject({ state: "enabled", enabled: 2 });
    expect(byKind.github?.state).toBe("disabled");
    expect(byKind.google?.state).toBe("unconfigured");
    expect(byKind.feishu?.state).toBe("unconfigured");
  });
});
