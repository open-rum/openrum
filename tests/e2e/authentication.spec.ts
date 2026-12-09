import { expect, test } from "@playwright/test";

test("the login page offers every configured method and reports directory sign-in failures", async ({
  page,
}) => {
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/setup/status") return route.fulfill({ json: { initialized: true } });
    if (path === "/api/v1/auth/me")
      return route.fulfill({ status: 401, json: { error: { code: "UNAUTHENTICATED" } } });
    if (path === "/api/v1/auth/methods")
      return route.fulfill({
        json: {
          local: true,
          providers: [
            { id: "google", kind: "google", label: "Google" },
            { id: "github", kind: "github", label: "GitHub" },
            { id: "ldap", kind: "ldap", label: "公司目录" },
            { id: "company", kind: "oidc", label: "企业 SSO" },
          ],
        },
      });
    if (path === "/api/v1/auth/providers/ldap/ldap/login")
      return route.fulfill({
        status: 401,
        json: {
          error: { code: "INVALID_CREDENTIALS", message: "Directory credentials are invalid." },
        },
      });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto("/login?returnTo=%2Fprojects%2Fexample");
  await expect(page.getByRole("form", { name: "登录 OpenRUM" })).toBeVisible();
  for (const name of ["Google", "GitHub", "企业 SSO"]) {
    await expect(page.getByRole("button", { name: `使用 ${name} 登录` })).toBeVisible();
  }
  await page.getByRole("button", { name: "公司目录", exact: true }).click();
  await page.getByRole("textbox", { name: "目录用户名" }).fill("alice");
  await page.getByLabel("目录密码").fill("incorrect-password");
  await page
    .getByRole("form", { name: "公司目录表单" })
    .getByRole("button", { name: "登录" })
    .click();
  await expect(page.getByText("目录用户名或密码不正确。", { exact: true })).toBeVisible();
});

test("pending users only see status and sign-out", async ({ page }) => {
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      json: {
        userId: "pending",
        email: "new@example.test",
        displayName: "New",
        accessStatus: "pending",
        hasPassword: false,
      },
    }),
  );
  // A protected page sends a pending account to the awaiting-access screen.
  await page.goto("/projects");
  await expect(page).toHaveURL(/\/awaiting-access/);
  await expect(page.getByRole("heading", { name: "等待组织授权" })).toBeVisible();
  await expect(page.getByText(/等待实例管理员批准/)).toBeVisible();
  await expect(page.getByRole("button", { name: "退出登录" })).toBeVisible();
  await expect(page.getByRole("link", { name: "创建组织" })).toHaveCount(0);
});
