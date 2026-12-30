// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
  vi.unstubAllEnvs();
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
    expect(screen.queryByRole("link", { name: "管理登录方式" })).toBeNull();
    expect(screen.queryByRole("link", { name: "管理项目密钥" })).toBeNull();
    expect(getAdminAuthentication).not.toHaveBeenCalled();
    expect(listProjectKeys).not.toHaveBeenCalled();
  });

  it("lets organization admins manage keys without fetching DSNs or instance settings", async () => {
    show({}, "admin");
    expect(await screen.findByRole("link", { name: "管理项目密钥" })).toBeTruthy();
    expect(getAdminAuthentication).not.toHaveBeenCalled();
    expect(listProjectKeys).not.toHaveBeenCalled();
  });

  it("keeps instance permissions independent of project roles", async () => {
    show({ instanceRole: "instance_owner" });
    expect(await screen.findByText("飞书")).toBeTruthy();
    expect(getAdminAuthentication).toHaveBeenCalledOnce();
    expect(screen.queryByRole("link", { name: "管理项目密钥" })).toBeNull();
  });

  it("does not offer setup or token creation on an instance without MCP", async () => {
    mcpAnswers(404);
    show({});
    expect(await screen.findByText("未启用")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "查看配置" })).toBeNull();
    expect(screen.queryByRole("link", { name: "管理访问令牌" })).toBeNull();
  });

  it("recovers from an inconclusive probe and exposes setup only on demand", async () => {
    mcpAnswers(502);
    show({});
    const retry = await screen.findByRole("button", { name: "重试" });
    mcpAnswers(401);
    fireEvent.click(retry);
    const toggle = await screen.findByRole("button", { name: "查看配置" });
    expect(screen.queryByText(/claude mcp add/)).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText(/claude mcp add/).textContent).toContain(
      window.location.origin + "/mcp",
    );
    expect(screen.getByRole("link", { name: "管理访问令牌" })).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByText(/claude mcp add/)).toBeNull();
  });

  it("keeps playground configuration isolated from the host and account", async () => {
    vi.stubEnv("VITE_DEMO_MODE", "true");
    show({});
    fireEvent.click(await screen.findByRole("button", { name: "预览配置" }));
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByText(/claude mcp add/).textContent).toContain(
      "https://openrum.example.com/mcp",
    );
    expect(screen.queryByRole("link", { name: "管理访问令牌" })).toBeNull();
  });
});
