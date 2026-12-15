// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createBrowserHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "@/components/theme/ThemeProvider";

const server = setupServer();
beforeAll(() => {
  window.scrollTo = vi.fn();
  window.matchMedia = (media) => ({
    matches: false,
    media,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  });
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

const retention = {
  namespace: "retention",
  key: "rawDays",
  effectiveValue: 14,
  version: 1,
  locked: false,
  source: "default",
  updatedAt: null,
};

function installAdminHandlers(emailConfigured: boolean) {
  server.use(
    http.get("/api/v1/admin/email", () =>
      HttpResponse.json(
        emailConfigured
          ? {
              configured: true,
              source: "deployment",
              locked: true,
              managedSecretsAvailable: false,
              settings: {
                host: "smtp.example.com",
                port: 587,
                security: "starttls",
                username: "mailer@example.com",
                from: "OpenRUM <noreply@example.com>",
                passwordSet: true,
              },
              managedOverridden: false,
            }
          : {
              configured: false,
              source: "none",
              locked: false,
              managedSecretsAvailable: true,
              settings: null,
              managedOverridden: false,
            },
      ),
    ),
    http.get("/api/v1/admin/object-storage", () =>
      HttpResponse.json({
        provider: "none",
        providerLabel: "未配置",
        configured: false,
        region: "",
        bucket: "",
        endpoint: "",
        diagnosticPrefix: "",
        credentialSource: "none",
        maskedIdentity: "",
        managedBy: "none",
        testAvailable: false,
        managedSecretsAvailable: true,
        configurationSource: "none",
        deleteAllowed: true,
      }),
    ),
    http.get("/api/v1/admin/authentication", () =>
      HttpResponse.json({
        managedSecretsAvailable: true,
        publicBaseUrl: "https://rum.example.com",
        providers: [],
      }),
    ),
    http.get("/api/v1/admin/registration", () =>
      HttpResponse.json({
        open: false,
        emailEnabled: false,
        mailConfigured: emailConfigured,
        updatedAt: null,
      }),
    ),
    http.get("/api/v1/admin/configuration", () => HttpResponse.json({ settings: [retention] })),
    http.get("/api/v1/auth/me", () =>
      HttpResponse.json({
        userId: "u-1",
        email: "owner@example.com",
        displayName: "Owner",
        instanceRole: "instance_owner",
        accessStatus: "approved",
        hasPassword: true,
      }),
    ),
  );
}

vi.mock("@openrum/console-monitoring", () => ({
  startConsoleMonitoring: vi.fn(() => ({ close: vi.fn(async () => {}) })),
}));

async function renderSetupOptional(url = "/setup/optional", enabled = true) {
  const { startConsoleMonitoring } = await import("@openrum/console-monitoring");
  vi.mocked(startConsoleMonitoring).mockClear();
  window.history.replaceState(null, "", url);
  const { router: appRouter } = await import("@/app/routes");
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, retry: false } },
  });
  const router = createRouter({
    routeTree: appRouter.routeTree,
    context: { queryClient },
    history: createBrowserHistory(),
  });
  queryClient.setQueryData(["auth", "setup-status"], { initialized: true });
  queryClient.setQueryData(["system", "version", "current"], { currentVersion: "1" });
  queryClient.setQueryData(["system", "version"], { currentVersion: "1", checkEnabled: false });
  queryClient.setQueryData(["storage-pressure"], { mode: "normal" });
  queryClient.setQueryData(["organizations"], {
    organizations: [{ id: "org", name: "OpenRUM", role: "owner", system: true }],
  });
  queryClient.setQueryData(["projects", "org"], {
    projects: [
      {
        id: "builtin",
        name: "OpenRUM Console",
        system: true,
        status: "active",
        sdkPlatform: "react",
      },
    ],
  });
  queryClient.setQueryData(["project-list-summaries", "org"], { summaries: {} });
  const paths: string[] = [];
  const stop = router.subscribe("onResolved", ({ toLocation }) => paths.push(toLocation.pathname));
  const config = vi.fn(() =>
    enabled
      ? HttpResponse.json({
          projectId: "builtin",
          organizationId: "org",
          dsn: "test",
          apiSampleRate: 1,
        })
      : new HttpResponse(null, { status: 204 }),
  );
  server.use(http.get("/api/v1/console-monitoring", config));
  await router.load();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
  return {
    ...view,
    router,
    paths,
    config,
    startConsoleMonitoring,
    dispose: () => {
      stop();
      cleanup();
      router.history.destroy();
      queryClient.clear();
      window.history.replaceState(null, "", "/");
    },
  };
}

describe("optional setup", () => {
  it("allows inspecting a deployment-managed service without opening another editor", async () => {
    installAdminHandlers(true);
    const view = await renderSetupOptional();
    try {
      const email = await view.findByRole("button", { name: /邮件服务.*已启用/ });
      email.focus();
      await userEvent.keyboard("{Enter}");
      await view.findByRole("button", { name: "发送测试邮件" });
      expect(view.container.querySelector("#smtp-host")).toBeNull();
      await userEvent.click(view.getByRole("button", { name: "返回可选配置" }));
      await waitFor(() => expect(document.activeElement?.id).toBe("setup-email"));
      expect(view.config).not.toHaveBeenCalled();
    } finally {
      view.dispose();
    }
  });

  it("keeps an edited SMTP draft when leaving is cancelled and clears it only after confirmation", async () => {
    installAdminHandlers(false);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const view = await renderSetupOptional("/setup/optional?step=email");
    try {
      const host = await view.findByLabelText("服务器地址");
      await userEvent.type(host, "smtp.example.com");
      const back = view.getByRole("button", { name: "返回可选配置" });
      await userEvent.click(back);
      await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
      expect((host as HTMLInputElement).value).toBe("smtp.example.com");
      confirm.mockReturnValue(true);
      await userEvent.click(back);
      await userEvent.click(await view.findByRole("button", { name: /邮件服务.*未配置/ }));
      expect(((await view.findByLabelText("服务器地址")) as HTMLInputElement).value).toBe("");
      await userEvent.click(view.getByRole("button", { name: "返回可选配置" }));
      await view.findByRole("button", { name: "进入项目列表" });
      expect(confirm).toHaveBeenCalledTimes(2);
    } finally {
      view.dispose();
    }
  });

  it("guards provider changes and does not carry a secret into a different provider", async () => {
    installAdminHandlers(false);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const view = await renderSetupOptional("/setup/optional?step=auth");
    try {
      const secret = (await view.findByLabelText("Client Secret")) as HTMLInputElement;
      await waitFor(() => expect(secret.disabled).toBe(false));
      await userEvent.type(secret, "private-draft");
      const github = view.getByRole("button", { name: "选择 GitHub 登录方式" });
      await userEvent.click(github);
      expect(confirm).toHaveBeenCalledOnce();
      expect(secret.value).toBe("private-draft");
      confirm.mockReturnValue(true);
      await userEvent.click(github);
      expect((view.getByLabelText("Client Secret") as HTMLInputElement).value).toBe("");
      await userEvent.click(view.getByRole("button", { name: "返回可选配置" }));
      await view.findByRole("button", { name: "进入项目列表" });
      expect(confirm).toHaveBeenCalledTimes(2);
    } finally {
      view.dispose();
    }
  });

  it("recovers from a partial read failure without treating unavailable status as unconfigured", async () => {
    installAdminHandlers(true);
    server.use(
      http.get("/api/v1/admin/email", () => new HttpResponse(null, { status: 503 }), {
        once: true,
      }),
    );
    const view = await renderSetupOptional();
    try {
      await view.findByRole("button", { name: /邮件服务.*读取失败/ });
      await userEvent.click(view.getByRole("button", { name: "重试" }));
      await view.findByRole("button", { name: /邮件服务.*已启用/ });
      expect(view.config).not.toHaveBeenCalled();
    } finally {
      view.dispose();
    }
  });

  it.each([true, false])(
    "enters Projects through preparation, monitoring enabled=%s",
    async (enabled) => {
      installAdminHandlers(false);
      if (enabled)
        server.use(http.get("/api/v1/admin/email", () => new HttpResponse(null, { status: 503 })));
      const view = await renderSetupOptional(
        enabled ? "/setup/optional" : "/setup/optional?step=retention",
        enabled,
      );
      const { config, paths, router, startConsoleMonitoring } = view;
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      try {
        if (enabled) {
          await view.findByRole("button", { name: /邮件服务.*读取失败/ });
          expect(config).not.toHaveBeenCalled();
          await userEvent.click(await view.findByRole("button", { name: "进入项目列表" }));
        } else {
          const save = vi.fn(() =>
            HttpResponse.json({ ...retention, effectiveValue: 16, source: "instance" }),
          );
          server.use(
            http.post("/api/v1/auth/reauthenticate", () =>
              HttpResponse.json({ elevated: true, expiresInSeconds: 300 }),
            ),
            http.patch("/api/v1/admin/configuration", save),
          );
          const input = await view.findByLabelText("原始事件");
          await userEvent.clear(input);
          await userEvent.type(input, "16");
          await userEvent.click(view.getByRole("button", { name: "保存并进入项目列表" }));
          const dialog = await view.findByRole("dialog");
          expect(config).not.toHaveBeenCalled();
          expect(save).not.toHaveBeenCalled();
          await userEvent.type(dialog.querySelector("input")!, "temporary");
          await userEvent.click(view.getByRole("button", { name: "验证并保存" }));
          await waitFor(() => expect(save).toHaveBeenCalledOnce());
        }
        await view.findByRole("link", { name: "OpenRUM Console · OpenRUM" });
        expect(paths).toContain("/setup/prepare");
        expect(paths.some((path) => path === "/" || path.endsWith("/overview"))).toBe(false);
        expect(router.state.location.pathname).toBe("/projects");
        expect(startConsoleMonitoring).toHaveBeenCalledTimes(enabled ? 1 : 0);
        if (enabled)
          expect(startConsoleMonitoring).toHaveBeenCalledWith("test", "u-1", expect.any(Function), {
            flushFirstView: true,
            apiSampleRate: 1,
          });
        expect(confirm).not.toHaveBeenCalled();
      } finally {
        view.dispose();
      }
    },
  );
});
