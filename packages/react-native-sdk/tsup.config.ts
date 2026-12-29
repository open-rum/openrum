import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    navigation: "src/navigation.ts",
  },
  format: ["esm", "cjs"],
  target: "es2022",
  dts: true,
  splitting: true,
  clean: true,
  minify: true,
  external: ["react", "react-native"],
  noExternal: ["@openrum/protocol"],
});
