import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm", "cjs"],
  target: "es2020",
  dts: true,
  splitting: false,
  minify: true,
  clean: false,
  noExternal: ["@openrum/protocol"],
});
