import { defineConfig } from "tsup";

const shared = {
  target: "es2022",
  minify: true,
  // The protocol package is private and never published, and @rrweb/record pulls
  // conflicting @types/* dependencies into consumer TypeScript 5 projects, so both
  // are bundled into their respective entries (code-splitting keeps @rrweb/record
  // strictly inside dist/replay.js).
  noExternal: ["web-vitals", "@openrum/protocol", "@rrweb/record"],
} as const;

export default defineConfig([
  {
    ...shared,
    // The React, Vue, and Replay entries share the main entry's client through a chunk,
    // so `@openrum/browser/replay` never adds weight to the main entry.
    entry: {
      index: "src/index.ts",
      react: "src/react.ts",
      vue: "src/vue.ts",
      replay: "src/replay/index.ts",
    },
    format: ["esm"],
    // tsconfig maps @openrum/protocol to its source, so the declarations inline its types too.
    dts: true,
    splitting: true,
    clean: true,
  },
  {
    ...shared,
    entry: { index: "src/global.ts" },
    format: ["iife"],
    globalName: "OpenRUM",
    outExtension: () => ({ js: ".iife.js" }),
  },
  {
    ...shared,
    noExternal: ["@rrweb/record", "@openrum/protocol"],
    entry: { replay: "src/replay/global.ts" },
    format: ["iife"],
    globalName: "OpenRUMReplay",
    outExtension: () => ({ js: ".iife.js" }),
  },
  {
    ...shared,
    // Inlined by applications in <head>; see src/loader/snippet.ts.
    entry: { loader: "src/loader/snippet.ts" },
    format: ["iife"],
    outExtension: () => ({ js: ".min.js" }),
  },
]);
