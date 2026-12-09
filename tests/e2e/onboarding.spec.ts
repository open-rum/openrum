import { expect, test } from "@playwright/test";
import { mockOpenRUM, projectId } from "./mockOpenRUM";

test("a new project gets its SDK snippet, receives a test event and opens the dashboard", async ({
  page,
}) => {
  await mockOpenRUM(page);

  await page.goto("/onboarding");
  await page.getByLabel("项目名称").fill("Magic Moment H5");
  await page.getByLabel("允许上报的站点").fill("http://127.0.0.1:4174");
  await page.getByRole("button", { name: "创建并接入" }).click();

  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/onboarding`));
  await expect(page.getByRole("heading", { name: "连接第一个真实页面" })).toBeVisible();
  await expect(page.getByText(/OpenRUM\.init|init\(/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "进入仪表盘" })).toBeDisabled();

  await page.getByRole("button", { name: "发送测试事件" }).click();
  await expect(page.getByRole("heading", { name: "接入状态" })).toBeVisible();
  await page.getByRole("link", { name: "进入仪表盘" }).click();

  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/overview`));
  await expect(page.getByRole("heading", { level: 1, name: /默认仪表盘/ })).toBeVisible();
});
