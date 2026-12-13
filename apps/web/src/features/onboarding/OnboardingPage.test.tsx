// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  sendTestEvent,
  createOnboardingKey,
  listProjectKeys,
  rotateProjectKey,
} from "@/lib/api/client";
import { OnboardingPage } from "./OnboardingPage";

vi.mock("@/lib/api/client", async (original) => ({
  ...(await original<typeof import("@/lib/api/client")>()),
  sendTestEvent: vi.fn(),
  createOnboardingKey: vi.fn(),
  listProjectKeys: vi.fn(),
  rotateProjectKey: vi.fn(),
  getConnectionStatus: vi.fn().mockResolvedValue({ keyConfigured: true }),
}));
vi.mock("@/lib/telemetry/productEvents", () => ({ recordProductEvent: vi.fn() }));
const dsn = "https://orr_pk_test@rum.example.com/ingest/v1/envelope";
const defaultKey = { id: "key", isDefault: true, dsn, revokedAt: null };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderPage(keys: object[], role = "owner", status = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(["organizations"], { organizations: [{ id: "org" }] });
  client.setQueryData(["project", "project"], {
    id: "project",
    role,
    sdkPlatform: "react",
    environment: "production",
  });
  client.setQueryData(["project-keys", "project"], { keys });
  client.setQueryData(["connection-status", "project"], {
    keyConfigured: true,
    lastEventReceivedAt: null,
    lastEventQueryableAt: null,
    ...status,
  });
  const root = createRootRoute({ component: Outlet });
  const routeTree = root.addChildren([
    createRoute({
      getParentRoute: () => root,
      path: "/projects/$projectId/onboarding",
      component: OnboardingPage,
    }),
  ]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/projects/project/onboarding"] }),
  });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("simplified onboarding", () => {
  it("distinguishes server acceptance from a browser SDK request", async () => {
    const user = userEvent.setup();
    vi.mocked(sendTestEvent).mockResolvedValue({
      eventId: "test-1",
      status: "accepted",
      acceptedAt: "2026-12-12T10:00:00Z",
    });
    renderPage([defaultKey], "owner", {
      sdkConnected: false,
      lastEventQueryableAt: "2026-12-12T10:00:00Z",
    });
    await user.click(await screen.findByText("服务端诊断"));
    await user.click(screen.getByRole("button", { name: "发送测试事件" }));
    expect(await screen.findByText("test-1")).toBeTruthy();
    expect(sendTestEvent).toHaveBeenCalledWith("project");
    expect(screen.queryByRole("link", { name: "进入仪表盘" })).toBeNull();
    expect(screen.getByRole("button", { name: "安装与配置" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
  });
  it("starts collapsed for connected projects and keeps diagnostics away from viewers", async () => {
    const user = userEvent.setup();
    renderPage([], "viewer", { sdkConnected: true, lastEventQueryableAt: "2026-12-12T10:00:00Z" });
    const setup = await screen.findByRole("button", { name: "安装与配置" });
    expect(setup.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("服务端诊断")).toBeNull();
    expect(screen.getByRole("link", { name: "接入文档" }).getAttribute("href")).toContain(
      "/sdk/browser/react/",
    );
    await user.click(setup);
    expect(screen.getByRole("button", { name: "复制配置" })).toBeTruthy();
  });
  it("shows the DSN inside the SDK configuration without duplicate DSN or progress sections", async () => {
    const view = renderPage([defaultKey]);
    await screen.findByText(
      (_, element) =>
        element?.tagName === "CODE" && Boolean(element.textContent?.includes(`dsn: "${dsn}"`)),
    );
    expect(view.container.querySelectorAll("pre code")).toHaveLength(2);
    expect(screen.queryByText("客户端 DSN", { exact: true })).toBeNull();
    expect(screen.queryByText("接入验证进度 · 历史成功记录")).toBeNull();
    expect(screen.queryByRole("list", { name: "四阶段接入进度" })).toBeNull();
    expect(screen.getByRole("button", { name: "复制配置" })).toBeTruthy();
  });

  it.each([false, true])(
    "retains key generation or legacy upgrade inside SDK configuration (legacy: %s)",
    async (legacy) => {
      vi.mocked(listProjectKeys).mockResolvedValue({ keys: [defaultKey] } as Awaited<
        ReturnType<typeof listProjectKeys>
      >);
      const user = userEvent.setup();
      renderPage(legacy ? [{ ...defaultKey, dsn: undefined }] : []);
      await user.click(
        await screen.findByRole("button", { name: legacy ? "升级默认 DSN" : "生成默认 DSN" }),
      );
      await waitFor(() =>
        expect(legacy ? rotateProjectKey : createOnboardingKey).toHaveBeenCalled(),
      );
      if (legacy) expect(rotateProjectKey).toHaveBeenCalledWith("project", "key");
      else expect(createOnboardingKey).toHaveBeenCalledWith("project");
      await screen.findByText(
        (_, element) =>
          element?.tagName === "CODE" && Boolean(element.textContent?.includes(`dsn: "${dsn}"`)),
      );
      expect(screen.queryByRole("button", { name: /默认 DSN/ })).toBeNull();
    },
  );

  it("keeps permission guidance for members without offering key creation", async () => {
    renderPage([], "member");
    await screen.findByText("请联系 Owner 或 Admin 获取默认 DSN，并填入下方 SDK 配置。");
    expect(screen.queryByRole("button", { name: /默认 DSN/ })).toBeNull();
  });
});
