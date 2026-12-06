import { resolve } from "node:path";
import type { Plugin } from "vite";
import {
  uploadSourceMaps,
  validateOptions,
  type OpenRUMLogger,
  type OpenRUMSourceMapOptions,
} from "./core.ts";

/**
 * Uploads the build's hidden Source Maps to an OpenRUM Release once Vite has written its
 * output, then removes the maps and their `sourceMappingURL` comments from the build.
 */
export function openRUMSourceMaps(options: OpenRUMSourceMapOptions): Plugin {
  let outDir: string | undefined;
  let logger: OpenRUMLogger | undefined;
  let buildFailed = false;
  return {
    name: "openrum-sourcemaps",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      // Validate only when Vite actually runs a build (apply: "build"), so
      // `vite dev` and `vite preview` do not fail when OPENRUM_UPLOAD_TOKEN is
      // exported in the shell without the rest of the CI variables.
      validateOptions(options);
      outDir = resolve(config.root, config.build.outDir);
      logger = config.logger;
    },
    buildEnd(error) {
      buildFailed = Boolean(error);
    },
    async closeBundle() {
      if (buildFailed) return;
      await uploadSourceMaps({
        ...options,
        outDir: options.outDir ?? outDir,
        logger: options.logger ?? logger,
      });
    },
  };
}

export default openRUMSourceMaps;
