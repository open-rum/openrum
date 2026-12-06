import react from "@vitejs/plugin-react";
import { openRUMSourceMaps } from "@openrum/sourcemap/vite";
import { defineConfig } from "vite";

const uploadSourceMaps = Boolean(process.env.OPENRUM_UPLOAD_TOKEN);

export default defineConfig({
  build: {
    sourcemap: uploadSourceMaps ? "hidden" : false,
  },
  plugins: [
    react(),
    ...(uploadSourceMaps
      ? [
          openRUMSourceMaps({
            baseUrl: process.env.OPENRUM_BASE_URL ?? "",
            projectId: process.env.OPENRUM_PROJECT_ID ?? "",
            release:
              process.env.OPENRUM_RELEASE ??
              process.env.VITE_APP_RELEASE ??
              "react-example@0.1.0",
          }),
        ]
      : []),
  ],
});
