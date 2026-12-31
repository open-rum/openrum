import { expect, it } from "vitest";
import { nativeDiagnosis, priorMemoryWarnings } from "./nativeDiagnosis";
it("distinguishes confirmed OOM from memory diagnostics and stalls", () => {
  expect(nativeDiagnosis("rn.android.oom")).toBe("OOM");
  expect(nativeDiagnosis("rn.ios.suspected_oom")).toBeUndefined();
  expect(nativeDiagnosis("rn.android.anr")).toBe("ANR");
  expect(nativeDiagnosis("rn.ios.signal")).toBe("crash");
});
it("excludes post-crash, stale, and unrelated session events", () => {
  const event = {
    kind: "custom",
    title: "rn.ios.memory_warning",
    timestamp: "2026-01-01T01:00:00Z",
  };
  expect(
    priorMemoryWarnings(
      [
        event,
        { ...event, kind: "error" },
        { ...event, title: "rn.ios.suspected_oom" },
        { ...event, timestamp: "2026-01-01T01:10:01Z" },
        { ...event, timestamp: "2026-01-01T00:53:00Z" },
      ],
      "2026-01-01T01:10:00Z",
    ),
  ).toBe(1);
});
