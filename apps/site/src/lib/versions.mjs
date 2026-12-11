// Current release versions for the public docs, read from versions.json at the repository root,
// so the release preparation pull request that bumps a version also updates every page that
// prints it. Pages write `{versions.openrum}`, `{versions.browser}`, `{versions.cli}` or
// `{versions.sourcemap}`; the key is the entry in versions.json.
import manifest from "../../../../versions.json" with { type: "json" };

/** @type {Record<string, string>} */
export const versions = manifest;

const placeholder = /\{versions\.([A-Za-z]+)\}/g;

/** @param {string} key */
function versionOf(key) {
  const version = versions[key];
  if (!version) {
    throw new Error(
      `Unknown version placeholder {versions.${key}}; use one of ${Object.keys(versions).join(", ")}`,
    );
  }
  return version;
}

/** @param {string} text */
export function substituteVersions(text) {
  return text.replace(placeholder, (_, key) => versionOf(key));
}

/**
 * Resolves the landing page release badge label: honors an explicit semver
 * override (e.g. PUBLIC_OPENRUM_RELEASE=v0.3.4) and otherwise formats
 * `versions.openrum` from versions.json so static builds that only copy
 * versions.json do not fall back to "Alpha".
 *
 * @param {string} configured
 * @param {string | undefined} [openrumVersion]
 */
export function currentReleaseLabel(configured, openrumVersion = versions.openrum) {
  if (/^v\d+\.\d+\.\d+/.test(configured)) return configured;
  if (openrumVersion && /^\d+\.\d+\.\d+/.test(openrumVersion)) return `v${openrumVersion}`;
  return configured;
}

/**
 * Replaces placeholders in prose, inline code, code blocks, link targets and raw HTML. In MDX a
 * bare `{versions.x}` in prose parses as an expression, so those nodes become plain text.
 */
export function remarkVersions() {
  /** @param {any} node */
  const visit = (node) => {
    if (node.type === "mdxTextExpression" || node.type === "mdxFlowExpression") {
      const key = /^\s*versions\.([A-Za-z]+)\s*$/.exec(node.value)?.[1];
      if (key) {
        const value = versionOf(key);
        for (const field of Object.keys(node)) delete node[field];
        Object.assign(node, { type: "text", value });
        return;
      }
    }
    if (typeof node.value === "string") node.value = substituteVersions(node.value);
    if (typeof node.url === "string") node.url = substituteVersions(node.url);
    if (Array.isArray(node.children)) node.children.forEach(visit);
  };
  return visit;
}
