// Fails when a version that ships to users disagrees with versions.json, the single list of
// current release versions (the public docs print it through `{versions.*}`). A release
// preparation pull request updates versions.json and every file checked here together; see
// docs/operations/releasing.md.
//
// Besides package.json files, a line that names a current version carries a marker comment:
// `versions.json:<key>` checks the first version on that line, and every line between
// `versions.json:<key> start` and `versions.json:end` is checked the same way.
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const VERSION_KEYS = [
  "openrum",
  "browser",
  "reactNative",
  "wechatMiniProgram",
  "sourcemap",
  "cli",
];

export const PACKAGE_MANIFESTS = {
  browser: "packages/browser-sdk/package.json",
  reactNative: "packages/react-native-sdk/package.json",
  wechatMiniProgram: "packages/wechat-miniprogram-sdk/package.json",
  sourcemap: "packages/sourcemap/package.json",
  cli: "packages/cli/package.json",
};

// Every file with marked lines. A file listed here without a marker fails the check, so a
// removed marker cannot silently leave an old version behind.
export const MARKED_FILES = [
  "deploy/helm/openrum/Chart.yaml",
  "deploy/helm/openrum/values.yaml",
  "deploy/compose/.env.production.example",
  "packages/browser-sdk/src/transport/sender.ts",
  "packages/react-native-sdk/src/transport.ts",
  "packages/wechat-miniprogram-sdk/src/transport.ts",
  "packages/protocol/src/dsn.ts",
  "services/api/internal/handlers/browser_sdk.go",
  "apps/web/src/features/onboarding/onboarding.test.tsx",
  "README.md",
  "README.zh-CN.md",
  "packages/browser-sdk/README.md",
];

// Not part of a longer dotted number such as 127.0.0.1.
const VERSION = /(?<![\d.])\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?!\.?\d)/;
const MARKER = /versions\.json:(end|[A-Za-z]+)(?:\s+(start))?/;

/**
 * Returns a message for each version in `source` that disagrees with `versions`.
 * @param {string} file
 * @param {string} source
 * @param {Record<string, string>} versions
 */
export function checkMarkedFile(file, source, versions) {
  const problems = [];
  let block = null;
  let marked = 0;
  source.split("\n").forEach((line, index) => {
    const where = `${file}:${index + 1}`;
    const marker = MARKER.exec(line);
    let key = block;
    if (marker) {
      if (marker[1] === "end") {
        if (!block) problems.push(`${where}: versions.json:end without a start`);
        block = null;
        return;
      }
      if (!(marker[1] in versions)) {
        problems.push(`${where}: unknown versions.json key ${JSON.stringify(marker[1])}`);
        return;
      }
      if (marker[2]) {
        block = marker[1];
        return;
      }
      key = marker[1];
    }
    if (!key) return;
    const found = VERSION.exec(line)?.[0];
    if (!found) {
      if (!block) problems.push(`${where}: marked line has no version`);
      return;
    }
    marked += 1;
    if (found !== versions[key]) {
      problems.push(`${where}: ${found} should be ${key} ${versions[key]} from versions.json`);
    }
  });
  if (block) problems.push(`${file}: versions.json:${block} start without an end`);
  if (marked === 0) problems.push(`${file}: no line is marked with versions.json:<key>`);
  return problems;
}

/** @param {string} root */
export async function checkVersions(root) {
  const read = (path) => readFile(join(root, path), "utf8");
  const versions = JSON.parse(await read("versions.json"));
  const problems = [];

  const keys = Object.keys(versions).sort();
  if (keys.join() !== [...VERSION_KEYS].sort().join()) {
    problems.push(`versions.json must have exactly ${VERSION_KEYS.join(", ")}; found ${keys}`);
  }
  for (const [key, version] of Object.entries(versions)) {
    if (typeof version !== "string" || VERSION.exec(version)?.[0] !== version) {
      problems.push(`versions.json: ${key} is not a version: ${JSON.stringify(version)}`);
    }
  }

  for (const [key, path] of Object.entries(PACKAGE_MANIFESTS)) {
    const { version } = JSON.parse(await read(path));
    if (version !== versions[key]) {
      problems.push(`${path}: version ${version} should be ${key} ${versions[key]}`);
    }
  }
  for (const file of MARKED_FILES) {
    problems.push(...checkMarkedFile(file, await read(file), versions));
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const problems = await checkVersions(root);
  if (problems.length > 0) {
    console.error("Release versions disagree with versions.json:");
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  console.log("Release versions agree with versions.json.");
}
