// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getChannels } from "@/lib/api/alerts";
import { getConnectionStatus, listProjectKeys } from "@/lib/api/client";
import type { Project } from "@/lib/api/projects";
import { getSourceMapStatus, listReleases } from "@/lib/api/releases";
import { getAdminAuthentication } from "@/lib/auth/providers";
import { sessionQueryOptions, type SessionUser } from "@/lib/auth/session";
import { ProjectIntegrations } from "./IntegrationsPage";

vi.mock("@/lib/api/alerts", async (original) => ({
  ...(await original<typeof import("@/lib/api/alerts")>()),
  getChannels: vi.fn(),
}));
vi.mock("@/lib/api/client", async (original) => ({
  ...(await original<typeof import("@/lib/api/client")>()),
  getConnectionStatus: vi.fn(),
  listProjectKeys: vi.fn(),
}));
vi.mock("@/lib/api/releases", async (original) => ({
  ...(await original<typeof import("@/lib/api/releases")>()),
  getSourceMapStatus: vi.fn(),
  listReleases: vi.fn(),
}));
vi.mock("@/lib/auth/providers", async (original) => ({
  ...(await original<typeof import("@/lib/auth/providers")>()),
  getAdminAuthentication: vi.fn(),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({
    children,
    to,
    className,
  }: {
    children: React.ReactNode;
    to: string;
    className?: string;
  }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function mcpAnswers(status: number) {
  // Only the MCP probe uses fetch directly; every API call here is mocked.
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status })));
}
beforeEach(() => {
  mcpAnswers(401);
  vi.mocked(getConnectionStatus).mockResolvedValue({
    keyConfigured: true,
    sdkConnected: true,
    lastSdkSeenAt: null,
    lastEventReceivedAt: "2026-12-01T00:00:00Z",
    lastEventQueryableAt: null,
    lastRejectReason: null,
    lastRejectAt: null,
  });
  vi.mocked(listProjectKeys).mockResolvedValue({ keys: [] });
  vi.mocked(getSourceMapStatus).mockResolvedValue({
    storage: "ready",
    maxArtifactBytes: 1,
    remapWindowDays: 7,
    deleteAllowed: true,
  });
  vi.mocked(listReleases).mockResolvedValue({ releases: [] });
  vi.mocked(getChannels).mockResolvedValue({ channels: [], canManage: false });
  vi.mocked(getAdminAuthentication).mockResolvedValue({
    managedSecretsAvailable: true,
    providers: [
      {
        id: "feishu",
        kind: "feishu",
        label: "飞书",
        enabled: true,
        configured: true,
        version: 1,
        settings: {},
      },
    ],
  });
});

const project = {
  id: "p1",
  name: "Store",
  organizationId: "o1",
  environment: "production",
  sdkPlatform: "react",
  role: "member",
} as Project;

function show(user: Partial<SessionUser>, role: Project["role"] = "member") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(sessionQueryOptions().queryKey, { userId: "u1", ...user } as SessionUser);
  return render(
    <QueryClientProvider client={client}>
      <ProjectIntegrations project={{ ...project, role }} />
    </QueryClientProvider>,
  );
}

describe("ProjectIntegrations", () => {
  it("hides sign-in settings and project keys from ordinary members", async () => {
    show({});
    expect(await screen.findByText("已接入")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "身份认证（SSO）" })).toBeNull();
    expect(getAdminAuthentication).not.toHaveBeenCalled();
    expect(listProjectKeys).not.toHaveBeenCalled();
    expect(screen.getByText("请联系 Owner 或 Admin 获取 DSN")).toBeTruthy();
  });

  it("shows every sign-in kind to the Instance Owner", async () => {
    show({ instanceRole: "instance_owner" }, "owner");
    expect(await screen.findByText("飞书 / Lark")).toBeTruthy();
    expect(screen.getByRole("region", { name: "身份认证（SSO）" })).toBeTruthy();
    expect(listProjectKeys).toHaveBeenCalled();
  });

  it("tells the reader when the instance does not serve MCP", async () => {
    mcpAnswers(404);
    show({});
    expect(await screen.findByText("当前实例未启用 MCP 服务")).toBeTruthy();
  });
});
