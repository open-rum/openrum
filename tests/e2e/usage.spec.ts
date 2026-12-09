import { expect, test } from "@playwright/test";
import { mockOpenRUM, projectId } from "./mockOpenRUM";

test("admin previews and saves sampling changes", async ({ page }) => {
  await mockOpenRUM(page, { projectExists: true, role: "admin" });
  await page.goto(`/settings/project/${projectId}/sampling`);
  await expect(page.getByRole("heading", { name: "采样配置" })).toBeVisible();
  if (process.env.OPENRUM_USAGE_SCREENSHOT)
    await page.screenshot({ path: process.env.OPENRUM_USAGE_SCREENSHOT, fullPage: true });
  const eventRate = page.getByRole("slider", { name: "页面、性能与自定义事件采样率" });
  for (let step = 0; step < 6; step += 1) await eventRate.press("PageDown");
  await expect(page.getByText("保存前预览")).toBeVisible();
  await page.getByRole("button", { name: "保存采样配置" }).click();
  await expect(page.getByRole("status")).toContainText("已保存");
  await expect(eventRate).toHaveAttribute("aria-valuenow", "40");
});

test("failed save rolls back and members remain read-only", async ({ page }) => {
  await mockOpenRUM(page, { projectExists: true, role: "owner", failProjectPatch: true });
  await page.goto(`/settings/project/${projectId}/sampling`);
  const eventRate = page.getByRole("slider", { name: "页面、性能与自定义事件采样率" });
  for (let step = 0; step < 7; step += 1) await eventRate.press("PageDown");
  await page.getByRole("button", { name: "保存采样配置" }).click();
  await expect(page.getByRole("alert")).toContainText("已回滚");
  await expect(eventRate).toHaveAttribute("aria-valuenow", "100");

  await page.unrouteAll();
  await mockOpenRUM(page, { projectExists: true, role: "member" });
  await page.reload();
  await expect(page.getByText("Member / Viewer 仅可查看")).toBeVisible();
  await expect(page.getByRole("button", { name: "保存采样配置" })).toBeDisabled();
});

test("a project can override the Browser SDK error limits and clear them again", async ({
  page,
}) => {
  await mockOpenRUM(page, { projectExists: true, role: "admin" });
  await page.goto(`/settings/project/${projectId}/sampling`);
  const card = page.locator("form").filter({ hasText: "错误上报限额" });
  await expect(card.getByText("使用 SDK 默认值", { exact: true })).toBeVisible();
  const window = card.getByLabel(/重复错误合并窗口/);
  const perMinute = card.getByLabel(/每分钟错误上限/);
  await expect(window).toHaveAttribute("placeholder", "默认 10,000");
  await perMinute.fill("0");
  await expect(card.getByText(/请输入 1–10,000 之间的整数/)).toBeVisible();
  await perMinute.fill("120");
  await window.fill("5000");
  const patch = page.waitForRequest(
    (request) => request.method() === "PATCH" && request.url().endsWith(`/projects/${projectId}`),
  );
  await card.getByRole("button", { name: "保存错误限额" }).click();
  expect((await patch).postDataJSON()).toEqual({
    errorDedupeWindowMs: 5000,
    maxErrorsPerMinute: 120,
  });
  await expect(card.getByText("项目自定义", { exact: true })).toBeVisible();
  if (process.env.OPENRUM_ERROR_LIMITS_SCREENSHOT)
    await card.screenshot({ path: process.env.OPENRUM_ERROR_LIMITS_SCREENSHOT });

  await window.fill("");
  await perMinute.fill("");
  const cleared = page.waitForRequest(
    (request) => request.method() === "PATCH" && request.url().endsWith(`/projects/${projectId}`),
  );
  await card.getByRole("button", { name: "保存错误限额" }).click();
  expect((await cleared).postDataJSON()).toEqual({
    errorDedupeWindowMs: null,
    maxErrorsPerMinute: null,
  });
  await expect(card.getByText("使用 SDK 默认值", { exact: true })).toBeVisible();
});
