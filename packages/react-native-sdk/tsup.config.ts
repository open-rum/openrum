import { defineConfig } from "tsup";

const shared = {
  format: ["esm", "cjs"] as ("esm" | "cjs")[],
  target: "es2022" as const,
  dts: true,
  splitting: false,
  minify: true,
  external: ["react", "react-native", "@openrum/react-native"],
  noExternal: ["@openrum/protocol"],
};

export default defineConfig([
  {
    ...shared,
    entry: { index: "src/index.ts" },
    clean: false,
  },
  {
    ...shared,
    entry: { navigation: "src/navigation.ts" },
    clean: false,
    esbuildPlugins: [
      {
        name: "externalize-openrum-rn-root",
        setup(build) {
          build.onResolve({ filter: /^\.\/index\.ts$/ }, () => ({
            path: "@openrum/react-native",
            external: true,
          }));
        },
      },
    ],
  },
]);
