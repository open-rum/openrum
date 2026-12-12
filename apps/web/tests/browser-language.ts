// Keep jsdom's preferred language deterministic. Individual locale tests can
// override either browser property without a test-only production code path.
if (typeof window !== "undefined") {
  Object.defineProperties(window.navigator, {
    languages: { configurable: true, value: ["zh-CN"] },
    language: { configurable: true, value: "zh-CN" },
  });
}
