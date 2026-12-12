import assert from "node:assert/strict";
import test from "node:test";
import config from "../vite.config.mjs";

test("production rejects even one rendered byte of demo UI, mode or fixtures in any chunk", () => {
  const plugin = config.plugins.find((item) => item.name === "exclude-demo-from-console");
  const check = (path, renderedLength) =>
    plugin.generateBundle.call(
      { error: assert.fail },
      {},
      {
        lazy: {
          type: "chunk",
          fileName: "lazy.js",
          modules: { ["/apps/web/src/" + path]: { renderedLength } },
        },
      },
    );
  check("app/App.tsx", 2048);
  for (const path of [
    "i18n/en/demo.ts",
    "demo/mode.ts",
    "demo/DevMockToggle.tsx",
    "demo/DemoBanner.tsx",
    "demo/api.ts",
    "features/apis/mockApis.ts",
  ]) {
    check(path, 0);
    assert.throws(() => check(path, 1), /Production chunk lazy.js includes/);
  }
});
