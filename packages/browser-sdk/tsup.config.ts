import { defineConfig } from "tsup";

const shared = {
  target: "es2022",
  minify: true,
  // The protocol package is private and never published, so it ships inside the bundle.
  noExternal: ["web-vitals", "@openrum/protocol"],
} as const;

export default defineConfig([
  {
    ...shared,
    // The React and Vue entries share the main entry's client through a chunk,
    // so `@openrum/browser/react` reports to the client `init()` started.
    entry: { index: "src/index.ts", react: "src/react.ts", vue: "src/vue.ts" },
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
    // Inlined by applications in <head>; see src/loader/snippet.ts.
    entry: { loader: "src/loader/snippet.ts" },
    format: ["iife"],
    outExtension: () => ({ js: ".min.js" }),
  },
]);
