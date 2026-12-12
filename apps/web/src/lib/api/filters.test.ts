import { expect, it } from "vitest";
import { filterDraft, invalidNetwork } from "./filters";

it("fills in missing built-ins as off without discarding unknown settings", () => {
  const empty = filterDraft({ builtin: {} });
  expect(empty.builtin).toEqual({
    bot: "off",
    localhost: "off",
    extension: "off",
    legacy_browsers: "off",
  });
  const saved = filterDraft({ builtin: { bot: "dry_run", future: "enforced" } });
  expect(saved.builtin).toEqual({ ...empty.builtin, bot: "dry_run", future: "enforced" });
  expect(saved.rules).toEqual([]);
});

it("only accepts addresses and CIDR for IP rules without restricting glob rules", () => {
  const rule = { kind: "ip", id: "net", mode: "dry_run" } as const;
  for (const pattern of [
    "192.0.2.1",
    "192.0.2.0/24",
    "2001:db8::1",
    "2001:db8::/32",
    "::ffff:192.0.2.5",
  ]) {
    expect(invalidNetwork({ ...rule, pattern })).toBe(false);
  }
  for (const pattern of ["", "*", "192.0.2.0/33", "2001:db8::/129", "localhost", "fe80::1%en0"]) {
    expect(invalidNetwork({ ...rule, pattern })).toBe(true);
  }
  expect(invalidNetwork({ ...rule, kind: "user_agent", pattern: "*probe*" })).toBe(false);
});
