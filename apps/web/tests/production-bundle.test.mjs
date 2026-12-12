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
          code: "",
          modules: { ["/apps/web/src/" + path]: { renderedLength } },
        },
      },
    );
  check("app/App.tsx", 2048);
  for (const path of [
    "i18n/en/demo.ts",
    "demo/en.ts",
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

test("production catches fixture strings copied into normal lazy dictionaries", () => {
  const plugin = config.plugins.find((item) => item.name === "exclude-demo-from-console");
  const check = (code) =>
    plugin.generateBundle.call(
      { error: assert.fail },
      {},
      {
        locale: {
          type: "chunk",
          fileName: "issues.js",
          modules: { "/apps/web/src/i18n/en/issues.ts": { renderedLength: code.length } },
          code,
        },
      },
    );
  check('const text = {浏览商品:"View item"}');
  for (const code of [
    "SPRING26",
    "Opened storefront",
    "Preview metric",
    "预览指标",
    'const text = {访问商品列表:"Viewed product list"}',
  ]) {
    assert.throws(() => check(code), /includes demo content/);
  }
});
