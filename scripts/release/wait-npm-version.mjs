// Polls npm's exact package-version endpoint with cache-busting headers/query so
// post-publish verification does not stall for minutes on cached packument metadata.
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const DEFAULT_REGISTRY = "https://registry.npmjs.org";

export function packageVersionUrl(packageName, version, attempt, registry = DEFAULT_REGISTRY) {
  const base = registry.replace(/\/+$/, "");
  const encodedPkg = encodeURIComponent(packageName);
  const encodedVersion = encodeURIComponent(version);
  return `${base}/${encodedPkg}/${encodedVersion}?_cb=${Date.now()}-${attempt}`;
}

/**
 * Waits until `packageName@version` is retrievable from the npm registry with a tarball URL.
 *
 * @param {string} packageName
 * @param {string} version
 * @param {{
 *   registry?: string,
 *   maxAttempts?: number,
 *   fastAttempts?: number,
 *   fastIntervalMs?: number,
 *   slowIntervalMs?: number,
 *   requestTimeoutMs?: number,
 *   fetchImpl?: typeof fetch,
 *   sleep?: (ms: number) => Promise<void>,
 * }} [options]
 */
export async function waitForNpmVersion(
  packageName,
  version,
  {
    registry = DEFAULT_REGISTRY,
    maxAttempts = 120,
    fastAttempts = 10,
    fastIntervalMs = 3000,
    slowIntervalMs = 5000,
    requestTimeoutMs = 15000,
    fetchImpl = fetch,
    sleep = delay,
  } = {},
) {
  if (!packageName || !version) {
    throw new Error("Expected package name and version");
  }

  let lastStatus = "unknown";
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const url = packageVersionUrl(packageName, version, attempt, registry);
    try {
      const response = await fetchImpl(url, {
        headers: {
          accept: "application/json",
          "cache-control": "no-cache",
          pragma: "no-cache",
        },
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      lastStatus = `HTTP ${response.status}`;
      if (response.ok) {
        const body = await response.json();
        if (body?.name === packageName && body?.version === version && body?.dist?.tarball) {
          return {
            name: body.name,
            version: body.version,
            tarball: body.dist.tarball,
            attempts: attempt,
          };
        }
        lastStatus = `unexpected metadata (${body?.name ?? "unknown"}@${body?.version ?? "unknown"})`;
      }
    } catch (error) {
      lastStatus = error instanceof Error ? error.message : String(error);
    }

    if (attempt < maxAttempts) {
      await sleep(attempt <= fastAttempts ? fastIntervalMs : slowIntervalMs);
    }
  }

  throw new Error(
    `${packageName}@${version} did not appear on npm after ${maxAttempts} attempts (last: ${lastStatus}).`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [packageName, version] = process.argv.slice(2);
  if (!packageName || !version) {
    console.error("Usage: node scripts/release/wait-npm-version.mjs <package-name> <version>");
    process.exit(1);
  }
  const result = await waitForNpmVersion(packageName, version);
  console.log(
    `${result.name}@${result.version} verified on npm after ${result.attempts} attempt(s): ${result.tarball}`,
  );
}
