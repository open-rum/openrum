export function nativeDiagnosis(mechanism?: string) {
  switch (mechanism) {
    case "rn.android.anr":
      return "ANR";
    case "rn.android.oom":
      return "OOM";
    case "rn.android.crash":
    case "rn.android.native_crash":
    case "rn.ios.signal":
    case "rn.ios.exception":
      return "crash";
  }
}

export function priorMemoryWarnings(
  events: ReadonlyArray<{ kind: string; title: string; timestamp: string }>,
  at: string,
) {
  const end = Date.parse(at);
  return events.filter(
    (item) =>
      item.kind === "custom" &&
      /^rn\.(android|ios)\.memory_warning$/.test(item.title) &&
      Date.parse(item.timestamp) <= end &&
      Date.parse(item.timestamp) >= end - 15 * 60000,
  ).length;
}
