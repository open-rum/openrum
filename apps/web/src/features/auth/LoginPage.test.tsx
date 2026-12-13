// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { LoginPage } from "./LoginPage";

const server = setupServer();
beforeAll(() => {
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
beforeEach(() => {
  server.use(
    http.get("/api/v1/auth/registration", () => HttpResponse.json({ open: false, email: false })),
    http.get("/api/v1/system/version/current", () =>
      HttpResponse.json({ currentVersion: "development" }),
    ),
  );
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());

function renderLogin(externalError?: "cancelled" | "expired", reset?: boolean) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <LoginPage
          returnTo="/projects/example"
          expired
          reset={reset}
          externalError={externalError}
        />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe("login methods", () => {
  it("keeps local sign-in and only shows enabled methods returned by the API", async () => {
    server.use(
      http.get("/api/v1/auth/methods", () =>
        HttpResponse.json({
          local: true,
          providers: [
            { id: "google", kind: "google", label: "Google" },
            { id: "company", kind: "oidc", label: "企业 SSO" },
            { id: "ldap", kind: "ldap", label: "公司目录" },
          ],
        }),
      ),
    );
    const view = renderLogin();
    expect(await view.findByRole("button", { name: "使用 Google 登录" })).toBeTruthy();
    expect(view.getByRole("button", { name: "使用 企业 SSO 登录" })).toBeTruthy();
    expect(view.getByRole("button", { name: "公司目录" })).toBeTruthy();
    expect(view.queryByRole("button", { name: "使用 GitHub 登录" })).toBeNull();
    expect(view.getByRole("form", { name: "登录 OpenRUM" })).toBeTruthy();
    expect(view.getByText("登录已过期，请重新登录。完成后会返回刚才的页面。")).toBeTruthy();
    expect(view.getByRole("link", { name: "忘记密码？" }).getAttribute("href")).toBe(
      "/forgot-password",
    );
  });

  it("reveals and masks the same password without submitting the form", async () => {
    server.use(
      http.get("/api/v1/auth/methods", () => HttpResponse.json({ local: true, providers: [] })),
    );
    const user = userEvent.setup();
    const view = renderLogin();
    const input = (await view.findByLabelText("密码")) as HTMLInputElement;
    expect(input.type).toBe("password");
    await user.type(input, "example");
    const toggle = view.getByRole("button", { name: "显示密码" });
    expect(toggle.getAttribute("type")).toBe("button");
    await user.click(toggle);
    expect(input.type).toBe("text");
    expect(input.value).toBe("example");
    await user.click(view.getByRole("button", { name: "隐藏密码" }));
    expect(input.type).toBe("password");
    expect(input.value).toBe("example");
  });

  it("shows confirmation banner after a password reset completes", async () => {
    server.use(
      http.get("/api/v1/auth/methods", () => HttpResponse.json({ local: true, providers: [] })),
    );
    const view = renderLogin(undefined, true);
    expect(await view.findByText("密码已重置，请使用新密码登录。")).toBeTruthy();
  });

  it.each([
    { id: "feishu", kind: "feishu", label: "飞书", icon: "lark" },
    { id: "lark", kind: "feishu", label: "Lark", icon: "lark" },
    { id: "dingtalk", kind: "dingtalk", label: "钉钉", icon: "dingtalk" },
    { id: "wecom", kind: "wecom", label: "企业微信", icon: "wecom" },
  ])("starts $label sign-in through the configured provider ID", async (provider) => {
    let started: unknown;
    server.use(
      http.get("/api/v1/auth/methods", () =>
        HttpResponse.json({ local: true, providers: [provider] }),
      ),
      http.post(`/api/v1/auth/providers/${provider.id}/start`, async ({ request }) => {
        started = await request.json();
        return HttpResponse.json({ error: { code: "PROVIDER_UNAVAILABLE" } }, { status: 502 });
      }),
    );
    const user = userEvent.setup();
    const view = renderLogin();
    const button = await view.findByRole("button", { name: `使用 ${provider.label} 登录` });
    expect(button.querySelector("img")?.getAttribute("src")).toContain(provider.icon);
    await user.click(button);
    await waitFor(() => expect(started).toEqual({ returnTo: "/projects/example" }));
    expect(view.queryByLabelText("目录用户名")).toBeNull();
  });

  it("shows the LDAP form, submits the safe return address and explains rejected credentials", async () => {
    server.use(
      http.get("/api/v1/auth/methods", () =>
        HttpResponse.json({
          local: true,
          providers: [{ id: "ldap", kind: "ldap", label: "公司目录" }],
        }),
      ),
    );
    let submitted: Record<string, unknown> | undefined;
    server.use(
      http.post("/api/v1/auth/providers/ldap/ldap/login", async ({ request }) => {
        submitted = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          { error: { code: "INVALID_CREDENTIALS", message: "Directory credentials are invalid." } },
          { status: 401 },
        );
      }),
    );
    const user = userEvent.setup();
    const view = renderLogin();
    await user.click(await view.findByRole("button", { name: "公司目录" }));
    expect(view.queryByRole("form", { name: "登录 OpenRUM" })).toBeNull();
    await user.type(view.getByRole("textbox", { name: "目录用户名" }), "alice");
    await user.type(view.getByLabelText("目录密码"), "wrong-password");
    await user.click(view.getByRole("button", { name: "显示目录密码" }));
    expect((view.getByLabelText("目录密码") as HTMLInputElement).type).toBe("text");
    await user.click(
      view.getByRole("form", { name: "公司目录表单" }).querySelector('button[type="submit"]')!,
    );
    await waitFor(() =>
      expect(submitted).toEqual({
        username: "alice",
        password: "wrong-password",
        returnTo: "/projects/example",
      }),
    );
    expect((await view.findByRole("alert")).textContent).toBe("目录用户名或密码不正确。");
    await user.click(view.getByRole("button", { name: "邮箱密码" }));
    expect(view.getByRole("form", { name: "登录 OpenRUM" })).toBeTruthy();
    expect(view.queryByRole("form", { name: "公司目录表单" })).toBeNull();
    await user.click(view.getByRole("button", { name: "公司目录" }));
    expect(view.queryByRole("alert")).toBeNull();
    expect((view.getByLabelText("目录密码") as HTMLInputElement).value).toBe("");
  });

  it("distinguishes cancelled authorization from an expired callback", async () => {
    server.use(
      http.get("/api/v1/auth/methods", () => HttpResponse.json({ local: true, providers: [] })),
    );
    const cancelled = renderLogin("cancelled");
    expect(cancelled.getByText("已取消外部授权，您可以选择其他登录方式。")).toBeTruthy();
    cleanup();
    const expired = renderLogin("expired");
    expect(expired.getByText("外部登录已过期，请重新开始。")).toBeTruthy();
  });
});

describe("registration", () => {
  it("links to sign-up only when registration is open", async () => {
    server.use(
      http.get("/api/v1/auth/methods", () => HttpResponse.json({ local: true, providers: [] })),
    );
    const closed = renderLogin();
    await closed.findByRole("form", { name: "登录 OpenRUM" });
    expect(closed.queryByRole("link", { name: "注册" })).toBeNull();
    cleanup();

    server.use(
      http.get("/api/v1/auth/registration", () => HttpResponse.json({ open: true, email: true })),
    );
    const open = renderLogin();
    expect((await open.findByRole("link", { name: "注册" })).getAttribute("href")).toBe(
      "/register",
    );
  });

  it("tells an unverified account to confirm its address and can resend the link", async () => {
    let resent: Record<string, unknown> | undefined;
    server.use(
      http.get("/api/v1/auth/methods", () => HttpResponse.json({ local: true, providers: [] })),
      http.post("/api/v1/auth/login", () =>
        HttpResponse.json(
          { error: { code: "EMAIL_NOT_VERIFIED", message: "Confirm your email address first." } },
          { status: 403 },
        ),
      ),
      http.post("/api/v1/auth/register/resend", async ({ request }) => {
        resent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ status: "verification_sent" }, { status: 202 });
      }),
    );
    const user = userEvent.setup();
    const view = renderLogin();
    await user.type(await view.findByLabelText("邮箱"), "nina@example.com");
    await user.type(view.getByLabelText("密码"), "Str0ng-pass");
    await user.click(view.getByRole("button", { name: "登录" }));
    expect((await view.findByRole("alert")).textContent).toContain("邮箱还没有验证");
    await user.click(view.getByRole("button", { name: "重新发送验证邮件" }));
    await waitFor(() => expect(resent).toEqual({ email: "nina@example.com" }));
    expect(await view.findByText("验证邮件已重新发送，请查收。")).toBeTruthy();
  });
});
