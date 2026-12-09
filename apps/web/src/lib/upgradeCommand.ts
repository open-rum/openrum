/**
 * Host command that upgrades a single-host Docker Compose deployment, shown next to the
 * Console's update notice. The Console only displays it; the upgrade runs on the host.
 */

/** Last release whose Compose bundle shipped without upgrade.sh. */
const LAST_RELEASE_WITHOUT_UPGRADE_SCRIPT = "0.3.1";
const RELEASE_DOWNLOADS = "https://github.com/open-rum/openrum/releases/download";

export type UpgradeCommand = {
  /** `script` runs the deployment's own upgrade.sh; `bootstrap` fetches it first. */
  kind: "script" | "bootstrap";
  command: string;
};

/** Returns `X.Y.Z` for a release version such as `v0.3.2`, otherwise null. */
function releaseVersion(value: string | undefined): string | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value?.trim() ?? "");
  return match ? `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}` : null;
}

function compareVersions(left: string, right: string): number {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

/**
 * Builds the upgrade command for a Compose deployment. Returns null for other deployments,
 * development builds, or when the latest version is not a newer release, so the Console
 * never prints a command built from unexpected input.
 */
export function upgradeCommand(
  currentVersion: string,
  latestVersion: string | undefined,
  deployment: string | undefined,
): UpgradeCommand | null {
  if (deployment !== "compose") return null;
  const current = releaseVersion(currentVersion);
  const latest = releaseVersion(latestVersion);
  if (!current || !latest || compareVersions(latest, current) <= 0) return null;

  if (compareVersions(current, LAST_RELEASE_WITHOUT_UPGRADE_SCRIPT) > 0) {
    return { kind: "script", command: `./upgrade.sh --to ${latest}` };
  }
  const bundle = `openrum-compose-${latest}`;
  const base = `${RELEASE_DOWNLOADS}/v${latest}`;
  // One && chain: a failed download or checksum stops before anything runs. awk
  // compares the file name exactly, so no other entry can stand in for the bundle.
  return {
    kind: "bootstrap",
    command: [
      `curl -fsSL -O ${base}/${bundle}.tar.gz -O ${base}/SHA256SUMS &&`,
      `  awk '$2 == "${bundle}.tar.gz"' SHA256SUMS | sha256sum -c - &&`,
      `  tar -xzf ${bundle}.tar.gz &&`,
      `  ./${bundle}/upgrade.sh --install-dir "$PWD"`,
    ].join(" \\\n"),
  };
}
