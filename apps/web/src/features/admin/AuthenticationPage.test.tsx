// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { AdminAuthProvider } from "@/lib/auth/providers";
import { AuthenticationPage } from "./AuthenticationPage";

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: "error" });
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.releasePointerCapture = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());

function renderPage(
  managedSecretsAvailable: boolean,
  providers: AdminAuthProvider[] = [],
  registration: {
    open: boolean;
    emailEnabled: boolean;
    mailConfigured: boolean;
    source?: "default" | "managed" | "deployment";
    locked?: boolean;
    updatedAt: string | null;
  } = {
    open: false,
    emailEnabled: false,
    mailConfigured: false,
    updatedAt: null,
  },
) {
  server.use(
    http.get("/api/v1/auth/me", () =>
      HttpResponse.json({
        userId: "owner",
        email: "owner@example.test",
        displayName: "Owner",
        instanceRole: "instance_owner",
        accessStatus: "approved",
        hasPassword: true,
      }),
    ),
    http.get("/api/v1/admin/authentication", () =>
      HttpResponse.json({
        managedSecretsAvailable,
        providers,
        publicBaseUrl: "https://rum.example.test",
      }),
    ),
    http.get("/api/v1/admin/registration", () => HttpResponse.json(registration)),
  );
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthenticationPage />
    </QueryClientProvider>,
  );
}

describe("Instance authentication settings", () => {
  it("shows the key prerequisite and disables edits when managed secrets are unavailable", async () => {
    const view = renderPage(false);
    const user = userEvent.setup();
    expect(await view.findByText("需要启用加密托管")).toBeTruthy();
    expect(view.getByText(/OPENRUM_MASTER_KEY/)).toBeTruthy();
    expect(view.queryByRole("button", { name: "保存配置" })).toBeNull();
    const github = view.getByRole("button", { name: "选择 GitHub 登录方式" });
    expect(github.hasAttribute("disabled")).toBe(false);
    github.focus();
    await user.keyboard("{Enter}");
    expect(github.getAttribute("aria-pressed")).toBe("true");
    expect((view.getByLabelText("提供者 ID") as HTMLInputElement).value).toBe("github");
    await user.click(view.getByRole("button", { name: "选择 通用 OIDC 登录方式" }));
    expect(view.getByLabelText("Issuer URL")).toBeTruthy();
    expect(view.queryByRole("combobox", { name: "类型" })).toBeNull();
  });

  it("reverifies the Owner before saving and never displays the saved secret", async () => {
    const view = renderPage(true);
    const user = userEvent.setup();
    let saved: Record<string, unknown> | undefined;
    server.use(
      http.post("/api/v1/auth/reauthenticate", () =>
        HttpResponse.json({ elevated: true, expiresInSeconds: 300 }),
      ),
      http.put("/api/v1/admin/authentication/providers/google", async ({ request }) => {
        saved = (await request.json()) as Record<string, unknown>;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await view.findByRole("button", { name: "保存配置" });
    await user.type(view.getByRole("textbox", { name: "Client ID" }), "google-client");
    await user.type(view.getByLabelText("Client Secret"), "private-secret");
    await user.click(view.getByRole("checkbox", { name: "启用并在登录页展示" }));
    await user.click(view.getByRole("button", { name: "保存配置" }));
    await user.type(view.getByLabelText("当前密码"), "owner-password");
    await user.click(view.getByRole("button", { name: "确认并继续" }));
    await waitFor(() =>
      expect(saved).toMatchObject({
        kind: "google",
        enabled: true,
        secret: "private-secret",
        settings: { clientId: "google-client" },
      }),
    );
    expect(await view.findByText("登录方式已保存。")).toBeTruthy();
    expect(view.queryByText("private-secret")).toBeNull();
  });

  it("allows a saved disabled provider to be tested before enabling it", async () => {
    const view = renderPage(true, [
      {
        id: "directory",
        kind: "ldap",
        label: "Directory",
        enabled: false,
        configured: true,
        version: 1,
        settings: { ldapUrl: "ldaps://directory.example.test" },
      },
    ]);
    const user = userEvent.setup();
    let tested = false;
    server.use(
      http.post("/api/v1/auth/reauthenticate", () =>
        HttpResponse.json({ elevated: true, expiresInSeconds: 300 }),
      ),
      http.post("/api/v1/admin/authentication/providers/directory/test", () => {
        tested = true;
        return HttpResponse.json({ connected: true });
      }),
    );
    await user.click(await view.findByRole("button", { name: /Directory/ }));
    await user.click(view.getByRole("button", { name: "测试连接" }));
    await user.type(view.getByLabelText("当前密码"), "owner-password");
    await user.click(view.getByRole("button", { name: "确认并继续" }));
    await waitFor(() => expect(tested).toBe(true));
    expect(await view.findByText(/目录连接测试成功/)).toBeTruthy();
  });

  it.each([
    {
      kind: "feishu",
      choice: "飞书 / Lark",
      secretLabel: "App Secret",
      fields: { "App ID": "cli_test" },
      settings: { region: "lark", clientId: "cli_test" },
    },
    {
      kind: "dingtalk",
      choice: "钉钉",
      secretLabel: "Client Secret（AppSecret）",
      fields: { "Client ID（AppKey）": "ding_test" },
      settings: { clientId: "ding_test" },
    },
    {
      kind: "wecom",
      choice: "企业微信",
      secretLabel: "CorpSecret",
      fields: { CorpID: "wx_test", AgentID: "1000002" },
      settings: { corpId: "wx_test", agentId: "1000002" },
    },
  ])("validates and saves $kind credentials with the correct callback URL", async (fixture) => {
    const view = renderPage(true);
    const user = userEvent.setup();
    let saved: Record<string, unknown> | undefined;
    server.use(
      http.post("/api/v1/auth/reauthenticate", () =>
        HttpResponse.json({ elevated: true, expiresInSeconds: 300 }),
      ),
      http.put(`/api/v1/admin/authentication/providers/${fixture.kind}`, async ({ request }) => {
        saved = (await request.json()) as Record<string, unknown>;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await view.findByRole("button", { name: "保存配置" });
    await user.click(view.getByRole("button", { name: `选择 ${fixture.choice} 登录方式` }));
    const save = view.getByRole("button", { name: "保存配置" });

    await user.click(save);
    expect(view.queryByLabelText("当前密码")).toBeNull();
    if (fixture.kind === "feishu") {
      await user.selectOptions(view.getByRole("combobox", { name: "应用区域" }), "lark");
      expect((view.getByLabelText("显示名称") as HTMLInputElement).value).toBe("Lark");
    }
    for (const [name, value] of Object.entries(fixture.fields)) {
      await user.type(view.getByRole("textbox", { name }), value!);
    }
    await user.type(view.getByLabelText(fixture.secretLabel), "app-secret");
    if (fixture.kind === "wecom") {
      const agent = view.getByRole("textbox", { name: "AgentID" }) as HTMLInputElement;
      await user.type(agent, "x");
      expect(agent.validity.patternMismatch).toBe(true);
      await user.click(save);
      expect(view.queryByLabelText("当前密码")).toBeNull();
      await user.type(agent, "{Backspace}");
    }
    await user.click(view.getByRole("button", { name: "复制" }));
    expect(await navigator.clipboard.readText()).toBe(
      `https://rum.example.test/api/v1/auth/providers/${fixture.kind}/callback`,
    );
    await user.click(view.getByRole("checkbox", { name: "启用并在登录页展示" }));
    await user.click(save);
    await user.type(view.getByLabelText("当前密码"), "owner-password");
    await user.click(view.getByRole("button", { name: "确认并继续" }));
    await waitFor(() =>
      expect(saved).toMatchObject({
        kind: fixture.kind,
        settings: fixture.settings,
        enabled: true,
        secret: "app-secret",
      }),
    );
    expect(await view.findByText("登录方式已保存。")).toBeTruthy();
    expect((view.getByLabelText(fixture.secretLabel) as HTMLInputElement).value).toBe("");
  });

  it("shows deployment-managed providers and signup switch as read-only while still allowing connection tests", async () => {
    const view = renderPage(
      false,
      [
        {
          id: "ldap",
          kind: "ldap",
          label: "Company LDAP",
          enabled: true,
          configured: true,
          source: "deployment",
          locked: true,
          version: 1,
          settings: {
            ldapUrl: "ldaps://ldap.example.test:636",
            baseDn: "dc=example,dc=test",
            bindDn: "cn=reader,dc=example,dc=test",
            userFilter: "(uid={username})",
            idAttribute: "entryUUID",
            emailAttribute: "mail",
          },
        },
      ],
      {
        open: true,
        emailEnabled: false,
        mailConfigured: false,
        source: "deployment",
        locked: true,
        updatedAt: null,
      },
    );
    const user = userEvent.setup();
    let tested = false;
    server.use(
      http.post("/api/v1/auth/reauthenticate", () =>
        HttpResponse.json({ elevated: true, expiresInSeconds: 300 }),
      ),
      http.post("/api/v1/admin/authentication/providers/ldap/test", () => {
        tested = true;
        return HttpResponse.json({ connected: true });
      }),
    );

    const signupSwitch = await view.findByRole("switch", { name: "开放注册" });
    expect(signupSwitch.hasAttribute("disabled")).toBe(true);
    expect(view.getByText(/OPENRUM_AUTH_ALLOW_SIGNUP/)).toBeTruthy();

    await user.click(await view.findByRole("button", { name: /Company LDAP/ }));
    expect(await view.findByText("由部署环境配置（只读）")).toBeTruthy();
    expect(view.queryByRole("button", { name: "保存配置" })).toBeNull();
    expect(view.queryByRole("button", { name: "停用" })).toBeNull();
    expect((view.getByLabelText("显示名称") as HTMLInputElement).disabled).toBe(true);

    await user.click(view.getByRole("button", { name: "测试连接" }));
    await user.type(view.getByLabelText("当前密码"), "owner-password");
    await user.click(view.getByRole("button", { name: "确认并继续" }));
    await waitFor(() => expect(tested).toBe(true));
    expect(await view.findByText(/目录连接测试成功/)).toBeTruthy();
  });
});
