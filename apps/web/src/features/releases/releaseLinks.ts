import { reactNativeBuild } from "@/lib/reactNativeBuild";
import { tr } from "@/i18n/releases";
import { devMockMode } from "@/demo/mode";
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
  return tr(
    '// vite.config.ts\nimport { defineConfig } from "vite";\nimport { openRUMSourceMaps } from "@openrum/sourcemap/vite";\n\nconst uploadSourceMaps = Boolean(process.env.OPENRUM_UPLOAD_TOKEN);\n\nexport default defineConfig({\n  build: { sourcemap: uploadSourceMaps ? "hidden" : false },\n  plugins: [\n    ...(uploadSourceMaps\n      ? [\n          openRUMSourceMaps({\n            baseUrl: "{0}",\n            projectId: "{1}",\n            release: process.env.OPENRUM_RELEASE!,\n            // token 默认读取 process.env.OPENRUM_UPLOAD_TOKEN\n            // 脚本 URL 的路径前缀，例如 "static/app/"\n            urlPrefix: "",\n          }),\n        ]\n      : []),\n  ],\n});',
    import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode)
      ? "https://openrum.example.com"
      : origin,
    projectId,
  );
}

export function cliQuickStartSnippet(origin: string, projectId: string) {
  return tr(
    '# 在 CI 构建之后、打包镜像或部署之前运行（适用于 Next.js / Webpack 等）\npnpm add -D @openrum/cli\n\nOPENRUM_BASE_URL="{0}" \\\nOPENRUM_PROJECT_ID="{1}" \\\nOPENRUM_RELEASE="$GITHUB_SHA" \\\nOPENRUM_UPLOAD_TOKEN="$OPENRUM_UPLOAD_TOKEN" \\\npnpm exec openrum sourcemaps upload \\\n  --out-dir dist \\\n  --url-prefix ""',
    import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode)
      ? "https://openrum.example.com"
      : origin,
    projectId,
  );
}

export function proguardQuickStartSnippet(origin: string, projectId: string) {
  const baseUrl =
    import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode)
      ? "https://openrum.example.com"
      : origin;
  return `# 在 ./gradlew assembleRelease 生成混淆映射表之后运行\nOPENRUM_BASE_URL="${baseUrl}" \\\nOPENRUM_PROJECT_ID="${projectId}" \\\nOPENRUM_UPLOAD_TOKEN="$OPENRUM_UPLOAD_TOKEN" \\\nnpx @openrum/cli proguard upload \\\n  --release "1.4.0" \\\n  --dist "10400" \\\n  --file app/build/outputs/mapping/release/mapping.txt`;
}

export function dsymQuickStartSnippet(origin: string, projectId: string) {
  const baseUrl =
    import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode)
      ? "https://openrum.example.com"
      : origin;
  return `# 在 Xcode Archive 产出 .dSYM 包之后运行（macOS 自动调用 dwarfdump + nm 提取符号表）\nOPENRUM_BASE_URL="${baseUrl}" \\\nOPENRUM_PROJECT_ID="${projectId}" \\\nOPENRUM_UPLOAD_TOKEN="$OPENRUM_UPLOAD_TOKEN" \\\nnpx @openrum/cli dsym upload \\\n  --release "1.4.0" \\\n  --dist "42" \\\n  --file "$DWARF_DSYM_FOLDER_PATH/$DWARF_DSYM_FILE_NAME"`;
}

export function reactNativeSourceMapQuickStartSnippet(
  origin: string,
  projectId: string,
  platform: "ios" | "android" = "android",
) {
  const baseUrl =
    import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode)
      ? "https://openrum.example.com"
      : origin;
  return `# ${platform === "ios" ? "main.jsbundle.map" : "index.android.bundle.map"} → ./build/sourcemaps/\nOPENRUM_BASE_URL="${baseUrl}" \\\nOPENRUM_PROJECT_ID="${projectId}" \\\nOPENRUM_UPLOAD_TOKEN="$OPENRUM_UPLOAD_TOKEN" \\\nnpx @openrum/cli sourcemaps upload \\\n  --release "${reactNativeBuild.release}" \\\n  --dist "${reactNativeBuild[platform]}" \\\n  --out-dir ./build/sourcemaps \\\n  --url-prefix ""`;
}

export function wechatMiniProgramSourceMapQuickStartSnippet(origin: string, projectId: string) {
  const baseUrl =
    import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode)
      ? "https://openrum.example.com"
      : origin;
  return `# 解压 miniprogram-ci 导出的 Source Map（含 __APP__/app-service.js.map 及分包 .map）至 ./sourcemaps\nOPENRUM_BASE_URL="${baseUrl}" \\\nOPENRUM_PROJECT_ID="${projectId}" \\\nOPENRUM_UPLOAD_TOKEN="$OPENRUM_UPLOAD_TOKEN" \\\nnpx @openrum/cli sourcemaps upload \\\n  --release "1.0.0" \\\n  --out-dir ./sourcemaps \\\n  --url-prefix ""`;
}
