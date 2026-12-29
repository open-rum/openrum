// Compare blobs, not the PR title or an allowlist of paths alone. Any config,
// permission or non-version change must take the normal CI path.
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { MARKED_FILES, PACKAGE_MANIFESTS, VERSION_KEYS } from "./check-versions.mjs";

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const MARKER = /versions\.json:(end|[A-Za-z]+)(?:\s+(start))?/;
const ALLOWED_FILES = new Set([
  "versions.json",
  ...Object.values(PACKAGE_MANIFESTS),
  ...MARKED_FILES,
]);
const PRODUCT_ONLY_FILES = [
  "versions.json",
  "README.md",
  "README.zh-CN.md",
  "deploy/compose/.env.production.example",
  "deploy/helm/openrum/Chart.yaml",
  "deploy/helm/openrum/values.yaml",
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replaceVersionToken(line, oldVersion, nextVersion) {
  const token = new RegExp(
    `(?<![\\d.])${escapeRegExp(oldVersion)}(?!\\.?\\d)(?![0-9A-Za-z-])`,
    "g",
  );
  return line.replace(token, nextVersion);
}

function expectedMarkedContent(file, before, bumped) {
  let block = null;
  const hasMarkers = MARKER.test(before);
  return before
    .split("\n")
    .map((line) => {
      if (!hasMarkers) {
        if (
          file === "deploy/compose/.env.production.example" &&
          bumped.openrum &&
          line.startsWith("OPENRUM_IMAGE=")
        ) {
          return replaceVersionToken(line, bumped.openrum.old, bumped.openrum.next);
        }
        return line;
      }
      const marker = MARKER.exec(line);
      let key = block;
      if (marker) {
        if (marker[1] === "end") {
          block = null;
          return line;
        }
        if (marker[2]) {
          block = marker[1];
          return line;
        }
        key = marker[1];
      }
      if (!key || !bumped[key]) return line;
      return replaceVersionToken(line, bumped[key].old, bumped[key].next);
    })
    .join("\n");
}

/**
 * Returns the bumped release version keys when the diff between `base` and `head`
 * contains strictly version replacements in `versions.json`, the matching package
 * manifests, and marked files; otherwise returns null.
 *
 * @param {string} base
 * @param {string} head
 * @param {(...args: string[]) => string} [git]
 * @returns {string[] | null}
 */
export function releaseVersionOnly(
  base,
  head,
  git = (...args) => execFileSync("git", args, { encoding: "utf8" }),
) {
  if (![base, head].every((sha) => /^[a-f0-9]{40}$/.test(sha))) return null;
  const changed = git("diff", "--no-renames", "--name-only", "-z", base, head)
    .split("\0")
    .filter(Boolean);
  if (changed.length === 0 || !changed.includes("versions.json")) return null;
  if (changed.some((file) => !ALLOWED_FILES.has(file))) return null;
  if (git("diff", "--summary", base, head).trim()) return null;

  const read = (ref, file) => git("show", ref + ":" + file);
  let oldVersions;
  let nextVersions;
  try {
    oldVersions = JSON.parse(read(base, "versions.json"));
    nextVersions = JSON.parse(read(head, "versions.json"));
  } catch {
    return null;
  }

  const oldKeys = Object.keys(oldVersions).sort();
  const nextKeys = Object.keys(nextVersions).sort();
  if (
    oldKeys.length === 0 ||
    oldKeys.join() !== nextKeys.join() ||
    oldKeys.some((key) => !VERSION_KEYS.includes(key))
  ) {
    return null;
  }

  /** @type {Record<string, { old: string, next: string }>} */
  const bumped = {};
  for (const key of oldKeys) {
    const oldValue = oldVersions[key];
    const nextValue = nextVersions[key];
    if (typeof oldValue !== "string" || typeof nextValue !== "string") return null;
    if (!SEMVER.test(nextValue)) return null;
    if (oldValue !== nextValue) {
      bumped[key] = { old: oldValue, next: nextValue };
    }
  }
  const bumpedKeys = Object.keys(bumped);
  if (bumpedKeys.length === 0) return null;

  // Verify versions.json itself only changed the bumped key lines.
  const expectedVersionsFile = read(base, "versions.json")
    .split("\n")
    .map((line) => {
      for (const key of bumpedKeys) {
        if (new RegExp(`^\\s*"${escapeRegExp(key)}":`).test(line)) {
          return replaceVersionToken(line, bumped[key].old, bumped[key].next);
        }
      }
      return line;
    })
    .join("\n");
  if (expectedVersionsFile !== read(head, "versions.json")) return null;

  const changedSet = new Set(changed);

  // Verify every changed package manifest only changed its version field, and every bumped
  // package updated its manifest.
  for (const [key, manifest] of Object.entries(PACKAGE_MANIFESTS)) {
    const wasChanged = changedSet.has(manifest);
    if (!bumped[key]) {
      if (wasChanged) return null;
      continue;
    }
    if (!wasChanged) return null;
    const expectedManifest = read(base, manifest)
      .split("\n")
      .map((line) =>
        /^\s*"version":/.test(line)
          ? replaceVersionToken(line, bumped[key].old, bumped[key].next)
          : line,
      )
      .join("\n");
    if (expectedManifest !== read(head, manifest)) return null;
  }

  // Verify every changed marked file only changed marked lines for bumped keys.
  for (const file of changed) {
    if (file === "versions.json" || Object.values(PACKAGE_MANIFESTS).includes(file)) continue;
    const before = read(base, file);
    const expected = expectedMarkedContent(file, before, bumped);
    if (expected === before || expected !== read(head, file)) return null;
  }

  return bumpedKeys;
}

export function productOnly(
  base,
  head,
  git = (...args) => execFileSync("git", args, { encoding: "utf8" }),
) {
  const bumped = releaseVersionOnly(base, head, git);
  if (!bumped || bumped.length !== 1 || bumped[0] !== "openrum") return false;
  const changed = git("diff", "--no-renames", "--name-only", "-z", base, head)
    .split("\0")
    .filter(Boolean);
  return (
    changed.length === PRODUCT_ONLY_FILES.length &&
    changed.every((f) => PRODUCT_ONLY_FILES.includes(f))
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args[0] === "--any") {
    const keys = releaseVersionOnly(args[1], args[2]);
    if (keys) {
      console.log(keys.join(","));
      process.exitCode = 0;
    } else {
      process.exitCode = 1;
    }
  } else {
    process.exitCode = productOnly(args[0], args[1]) ? 0 : 1;
  }
}
