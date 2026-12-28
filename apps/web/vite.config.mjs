import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import demoMessages from "./src/demo/en.ts";

// Ad blockers (EasyPrivacy, Safari Content Blocker, uBlock) block requests whose
// URL contains "rrweb.js". Serve the self-contained rrweb ESM bundle and stylesheet
// through neutral virtual module IDs so neither dev nor production exposes "rrweb"
// in any network URL.
function domPlaybackVirtualPlugin() {
  const require = createRequire(import.meta.url);
  const rrwebDistDir = dirname(require.resolve("rrweb"));
  const jsPath = join(rrwebDistDir, "rrweb.js");
  const cssPath = join(rrwebDistDir, "style.css");
  const virtualJS = "\0virtual:dom-playback";
  const virtualCSS = "\0virtual:dom-playback.css";
  return {
    name: "openrum-dom-playback-virtual",
    enforce: "pre",
    resolveId(id) {
      if (id === "virtual:dom-playback") return virtualJS;
      if (id === "virtual:dom-playback.css") return virtualCSS;
      return null;
    },
    load(id) {
      if (id === virtualJS) return readFileSync(jsPath, "utf8");
      if (id === virtualCSS) return readFileSync(cssPath, "utf8");
      return null;
    },
  };
}

// Fixture copy can leak through an ordinary route dictionary even if every
// demo module is tree-shaken. Check rendered chunks, including lazy locales.
const demoMarkers = [
  "openrum.devMockMode",
  "openrum.demoBannerHidden",
  "Acme Shop",
  "formatDeliveryWindow(",
  "SPRING26",
  "Runner Pro 2",
  "Opened storefront",
  "预览指标",
  "Preview metric",
  "Showing simulated data",
  "使用模拟数据",
];

const demo = process.env.VITE_DEMO_MODE === "true";
let resolvedBase;
const demoBase = process.env.VITE_DEMO_BASE ?? "/playground/";
const backendProxy = process.env.OPENRUM_API_PROXY ?? "http://127.0.0.1:8080";

export default defineConfig({
  // Explicitly fold an absent flag, too. Leaving it undefined can retain a dynamic import.
  define: { "import.meta.env.VITE_DEMO_MODE": JSON.stringify(String(demo)) },
  base: demo ? demoBase : "/",
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  build: {
    target: "es2022",
    outDir: demo ? "dist/demo" : "dist/client",
    assetsInlineLimit: 0,
  },
  optimizeDeps: {
    // Optimize the lazy calendar and its locale together so their shared
    // chunks are known on the first dev-server pass. They still load on demand.
    include: ["react", "react-dom/client", "react-day-picker", "react-day-picker/locale"],
    exclude: ["rrweb"],
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: ["terminal.local"],
    // The console answers on one address whichever way the stack is running:
    // this server binds it during development, and the bundled proxy publishes
    // it when everything runs in containers. Sliding to the next free port on a
    // collision would quietly break that, and with it the origin the API
    // expects, so the collision is an error instead.
    port: Number(process.env.CONSOLE_PORT ?? (demo ? 5174 : 4173)),
    strictPort: true,
    proxy: demo
      ? undefined
      : {
          "^/api/": {
            target: backendProxy,
            changeOrigin: false,
          },
          "^/mcp$": {
            target: backendProxy,
            changeOrigin: false,
          },
          "^/sdk/": {
            target: backendProxy,
            changeOrigin: false,
          },
          // Lets a page served from the dev server reach ingest on the same origin,
          // which is what keeps the browser's origin equal to PUBLIC_BASE_URL.
          "^/ingest/": {
            target: process.env.OPENRUM_INGEST_PROXY ?? backendProxy,
            changeOrigin: false,
          },
        },
    warmup: {
      clientFiles: ["./src/main.tsx"],
    },
  },
  plugins: [
    domPlaybackVirtualPlugin(),
    react(),
    tailwindcss(),
    !demo && {
      name: "exclude-demo-from-console",
      apply: "build",
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk") continue;
          const leaked =
            demoMarkers.find((marker) => chunk.code.includes(marker)) ??
            Object.entries(demoMessages).find(
              ([key, value]) => chunk.code.includes(key) && chunk.code.includes(value),
            )?.[0];
          if (leaked)
            this.error(`Production chunk ${chunk.fileName} includes demo content: ${leaked}`);
          for (const [id, module] of Object.entries(chunk.modules)) {
            if (
              module.renderedLength &&
              /\/src\/(demo\/|i18n\/en\/demo\.ts|features\/[^/]+\/mock[A-Z])/.test(id)
            ) {
              this.error(`Production chunk ${chunk.fileName} includes ${id}`);
            }
          }
        }
      },
    },
    demo && {
      name: "playground-metadata",
      configResolved(config) {
        resolvedBase = config.base;
      },
      transformIndexHtml() {
        const base = resolvedBase;
        return [
          { tag: "meta", attrs: { name: "robots", content: "noindex" } },
          {
            tag: "meta",
            attrs: {
              "data-openrum-build": process.env.PUBLIC_COMMIT_SHA || "local",
              name: "application-name",
              content: "OpenRUM Playground",
            },
          },
          {
            tag: "link",
            attrs: {
              rel: "canonical",
              href: new URL(base, process.env.PUBLIC_SITE_URL || "https://openrum.dev").href,
            },
          },
        ];
      },
    },
  ],
});
