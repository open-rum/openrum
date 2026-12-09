import { expect, it } from "vitest";
import { HTTPError } from "@/lib/auth/session";
import { retentionErrorMessage } from "./retentionErrors";

function conflict(code: string) {
  return new HTTPError(409, code, "req-1", "English message from the API");
}

it("maps the retention error codes the API returns to Chinese", () => {
  expect(retentionErrorMessage(conflict("NO_RETENTION_CHANGES"))).toBe(
    "现有历史数据已符合当前保留策略，无需调整。",
  );
  expect(retentionErrorMessage(conflict("RETENTION_PREVIEW_EXPIRED"))).toBe(
    "当前概览已过期或已使用，请重新生成历史影响概览。",
  );
  expect(retentionErrorMessage(conflict("RETENTION_POLICY_CHANGED"))).toBe(
    "保留策略已发生变化，请刷新后重新生成概览。",
  );
});

it("leaves other errors to the caller", () => {
  expect(retentionErrorMessage(conflict("REAUTHENTICATION_FAILED"))).toBeNull();
  expect(retentionErrorMessage(new Error("network down"))).toBeNull();
});
