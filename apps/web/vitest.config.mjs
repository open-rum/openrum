import { defineConfig } from "vitest/config";
import vite from "./vite.config.mjs";

export default defineConfig({
  ...vite,
  test: { setupFiles: ["./tests/browser-language.ts"] },
});
