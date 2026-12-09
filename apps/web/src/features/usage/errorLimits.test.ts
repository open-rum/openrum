import { expect, it } from "vitest";
import { parseErrorLimit } from "./errorLimits";

it("treats an empty field as the SDK default and rejects values the SDK would ignore", () => {
  expect(parseErrorLimit("errorDedupeWindowMs", "  ")).toEqual({ value: null });
  expect(parseErrorLimit("errorDedupeWindowMs", "0")).toEqual({ value: 0 });
  expect(parseErrorLimit("errorDedupeWindowMs", "60000")).toEqual({ value: 60_000 });
  expect(parseErrorLimit("errorDedupeWindowMs", "60001").error).toBeTruthy();
  expect(parseErrorLimit("maxErrorsPerMinute", "0").error).toBeTruthy();
  expect(parseErrorLimit("maxErrorsPerMinute", "2.5").error).toBeTruthy();
  expect(parseErrorLimit("maxErrorsPerMinute", "-3").error).toBeTruthy();
  expect(parseErrorLimit("maxErrorsPerMinute", "120")).toEqual({ value: 120 });
});
