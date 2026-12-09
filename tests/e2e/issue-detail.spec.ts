import { expect, test } from "@playwright/test";
import { mockOpenRUM, projectId } from "./mockOpenRUM";

test("issue investigation reaches mapped source and event context", async ({ page }) => {
  await mockOpenRUM(page, { projectExists: true });
  await page.goto(`/projects/${projectId}/issues/v1%3Ae2e-0`);

  await expect(page.getByRole("heading", { level: 1, name: /TypeError/ })).toBeVisible();
  await expect(page.getByText("TypeError: checkout amount is undefined").first()).toBeVisible();
  const stack = page.getByRole("region", { name: "堆栈追踪" });
  await expect(stack.getByText("已还原源码")).toBeVisible();
  await expect(
    stack.getByRole("button", { name: "src/checkout/submit.ts 中的 submitOrder 位于 4:11" }),
  ).toBeVisible();
  await expect(stack.getByText("return api.post('/orders', { amount });")).toBeVisible();
  await expect(page.getByRole("region", { name: "行为时间线" })).toContainText("点击「提交订单」");
  await expect(page.getByRole("region", { name: /相关请求/ })).toContainText(
    "https://api.example/orders",
  );
});
