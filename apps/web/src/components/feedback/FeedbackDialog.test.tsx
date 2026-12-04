// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { FeedbackDialog } from "./FeedbackDialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("omits environment details when the user unchecks the privacy opt-in", async () => {
  const user = userEvent.setup();
  const open = vi.fn();
  vi.stubGlobal("open", open);

  render(<FeedbackDialog open onOpenChange={() => undefined} currentVersion="v0.1.4" />);

  await user.click(screen.getByRole("radio", { name: /功能建议/ }));
  await user.click(screen.getByRole("checkbox", { name: "附带 OpenRUM 版本与浏览器信息" }));
  await user.click(screen.getByRole("button", { name: "前往 GitHub 提交" }));

  const url = new URL(String(open.mock.calls[0]?.[0] ?? ""));
  expect(url.searchParams.get("template")).toBe("feature_request.yml");
  expect(url.searchParams.get("labels")).toBe("enhancement");
  expect(url.searchParams.has("environment")).toBe(false);
});
