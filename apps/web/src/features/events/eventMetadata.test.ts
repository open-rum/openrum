// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { recommended, useEventMetadata } from "./eventMetadata";

it("keeps the raw key searchable and isolates edits by scope and kind", () => {
  const hook = renderHook((scope: string) => useEventMetadata(scope), {
    initialProps: "user1.project1",
  });
  const info = { displayName: "付款完成", description: "渠道对账" };
  act(() => {
    expect(hook.result.current.save("custom", "purchase", info)).toBe(true);
  });
  expect(hook.result.current.get("click", "purchase").description).toBe("");
  for (const scope of ["user2.project1", "user1.project2"]) {
    hook.rerender(scope);
    expect(hook.result.current.get("custom", "purchase").description).toBe("");
  }
  hook.rerender("user1.project1");
  expect(hook.result.current.get("custom", "purchase").search).toContain(
    "付款完成 purchase 渠道对账",
  );
  act(() => {
    hook.result.current.save("custom", "purchase");
  });
  expect(hook.result.current.get("custom", "purchase").description).toBe("");
  hook.unmount();
});

it("marks only recommended custom events", () => {
  for (const name of ["view_item", "add_to_cart", "begin_checkout", "purchase"])
    expect(recommended("custom", name)).toBe(true);
  expect(recommended("click", "purchase")).toBe(false);
  expect(recommended("custom", "pay_failed")).toBe(false);
});

it("keeps raw event names and remembers only the user's own property selection", () => {
  const hook = renderHook((scope: string) => useEventMetadata(scope), {
    initialProps: "account.project",
  });
  const metadata = hook.result.current;
  expect(metadata.get("custom", "payment_failed").displayName).toBe("payment_failed");
  expect(metadata.property("custom", "payment_failed")).toBe("");
  metadata.setProperty("custom", "payment_failed", "platform");
  expect(metadata.property("custom", "payment_failed")).toBe("platform");
  expect(metadata.property("custom", "purchase")).toBe("");
  hook.rerender("account.other");
  expect(hook.result.current.property("custom", "payment_failed")).toBe("");
  metadata.setProperty("custom", "payment_failed", "");
  hook.unmount();
});
