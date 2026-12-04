// URL and naming helpers shared by the Source Map page, project settings and the Issue stack view.

export const OBJECT_STORAGE_SETTINGS_PATH = "/settings/instance/object-storage";

export type SampleFrame = {
  url: string;
  line: string;
  column: string;
};

export function sourceMapSettingsPath(projectId: string) {
  return `/settings/project/${encodeURIComponent(projectId)}/sourcemaps`;
}

/** Where upload tokens are managed: the Source Map page, since they only upload Source Maps. */
export function uploadTokensPath(projectId: string) {
  return `${sourceMapSettingsPath(projectId)}#upload-tokens`;
}

/** Source Map page with a release preselected (or prefilled for registration when missing). */
export function releaseUploadPath(
  projectId: string,
  version: string,
  dist?: string,
  sampleFrame?: Partial<SampleFrame>,
) {
  const parameters = new URLSearchParams({ release: version });
  if (dist) parameters.set("dist", dist);
  if (sampleFrame?.url?.trim()) {
    parameters.set("url", sampleFrame.url.trim());
    if (sampleFrame.line?.trim()) parameters.set("line", sampleFrame.line.trim());
    if (sampleFrame.column?.trim()) parameters.set("column", sampleFrame.column.trim());
  }
  return `${sourceMapSettingsPath(projectId)}?${parameters.toString()}`;
}

/** Reads `?release=&dist=` and optional match-tester frame params from a search string. */
export function readReleasePreselection(search: string) {
  const parameters = new URLSearchParams(search);
  const version = parameters.get("release")?.trim();
  if (!version) return undefined;
  const url = parameters.get("url")?.trim();
  const sampleFrame: SampleFrame | undefined = url
    ? {
        url,
        line: parameters.get("line")?.trim() || "1",
        column: parameters.get("column")?.trim() || "0",
      }
    : undefined;
  return {
    version,
    dist: parameters.get("dist")?.trim() ?? "",
    ...(sampleFrame ? { sampleFrame } : {}),
  };
}

/**
 * Extracts a script URL, line and column from a pasted stack frame line such as:
 * - `at checkout (https://shop.example.com/assets/app.js:1:48213)`
 * - `at https://shop.example.com/assets/app.js:1:48213`
 * - `checkout@https://shop.example.com/assets/app.js:1:48213`
 * - `https://shop.example.com/assets/app.js:1:48213`
 */
export function parseStackFrameInput(raw: string): SampleFrame | null {
  const line = raw.trim();
  if (!line) return null;
  const match = /(https?:\/\/[^\s)]+?):(\d+):(\d+)\)?\s*$/.exec(line);
  if (!match) return null;
  const [, url, row, col] = match;
  if (!url || !row || !col) return null;
  return { url, line: row, column: col };
}

/** artifactName the server expects for a script URL: its path without the leading "/", plus ".map". */
export function expectedArtifactName(scriptUrl: string) {
  try {
    const path = new URL(scriptUrl).pathname.replace(/^\/+/, "");
    return path ? `${decodeURIComponent(path)}.map` : undefined;
  } catch {
    return undefined;
  }
}

export function quickStartSnippet(origin: string, projectId: string) {
  return `// vite.config.ts
import { defineConfig } from "vite";
import { openRUMSourceMaps } from "@openrum/sourcemap/vite";

const uploadSourceMaps = Boolean(process.env.OPENRUM_UPLOAD_TOKEN);

export default defineConfig({
  build: { sourcemap: uploadSourceMaps ? "hidden" : false },
  plugins: [
    ...(uploadSourceMaps
      ? [
          openRUMSourceMaps({
            baseUrl: "${origin}",
            projectId: "${projectId}",
            release: process.env.OPENRUM_RELEASE!,
            // token 默认读取 process.env.OPENRUM_UPLOAD_TOKEN
            // 脚本 URL 的路径前缀，例如 "static/app/"
            urlPrefix: "",
          }),
        ]
      : []),
  ],
});`;
}

export function cliQuickStartSnippet(origin: string, projectId: string) {
  return `# 在 CI 构建之后、打包镜像或部署之前运行（适用于 Next.js / Webpack 等）
pnpm add -D @openrum/cli

OPENRUM_BASE_URL="${origin}" \\
OPENRUM_PROJECT_ID="${projectId}" \\
OPENRUM_RELEASE="$GITHUB_SHA" \\
OPENRUM_UPLOAD_TOKEN="$OPENRUM_UPLOAD_TOKEN" \\
pnpm exec openrum sourcemaps upload \\
  --out-dir dist \\
  --url-prefix ""`;
}
