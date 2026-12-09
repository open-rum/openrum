// Current release versions for the public docs, read from release-please's manifest so the
// release pull request that bumps a version also updates every page that prints it.
// Pages write `{versions.openrum}`, `{versions.browser}`, `{versions.cli}` or
// `{versions.sourcemap}`; the key is the component name in release-please-config.json.
import config from "../../../../release-please-config.json" with { type: "json" };
import manifest from "../../../../.release-please-manifest.json" with { type: "json" };

/** @type {Record<string, string>} */
export const versions = Object.fromEntries(
  Object.entries(config.packages).map(([path, { component }]) => {
    const version = /** @type {Record<string, string>} */ (manifest)[path];
    if (!version) throw new Error(`.release-please-manifest.json has no version for ${path}`);
    return [component, version];
  }),
);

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
