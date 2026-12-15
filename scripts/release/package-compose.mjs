// Packages the standalone single-host Docker Compose bundle attached to GitHub Releases.
// Keeps only runtime deployment files (no source tree) and writes a concise bundle README.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const defaultRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

export const BUNDLE_FILES = [
  { src: "deploy/compose/production.compose.yml", dst: "production.compose.yml" },
  { src: "deploy/compose/production.external-proxy.yml", dst: "production.external-proxy.yml" },
  { src: "deploy/compose/production.Caddyfile", dst: "production.Caddyfile" },
  {
    src: "deploy/compose/clickhouse/config.d/openrum-cluster.xml",
    dst: "clickhouse/config.d/openrum-cluster.xml",
  },
  {
    src: "deploy/compose/clickhouse/config.d/openrum-standalone.xml",
    dst: "clickhouse/config.d/openrum-standalone.xml",
  },
  { src: "deploy/compose/.env.production.example", dst: ".env.production.example" },
  { src: "deploy/compose/init.sh", dst: "init.sh", executable: true },
  { src: "deploy/compose/backup-production.sh", dst: "backup-production.sh", executable: true },
  { src: "deploy/compose/restore-production.sh", dst: "restore-production.sh", executable: true },
  { src: "deploy/compose/upgrade.sh", dst: "upgrade.sh", executable: true },
];

const UPGRADE_CONFIG = "deploy/compose/upgrade.conf";
const UPGRADE_LIST_KEYS = new Set(["RENAMED_ENV", "REMOVED_ENV", "ACK"]);
const SEMVER = /^\d+\.\d+\.\d+$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

function compareVersions(left, right) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/** Parses deploy/compose/upgrade.conf into the settings copied to the UPGRADE manifest. */
export function parseUpgradeConfig(text, version) {
  let minFromVersion = "";
  const lists = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Z_]+)=(.*)$/.exec(line);
    if (!match) throw new Error(`${UPGRADE_CONFIG}:${index + 1}: expected KEY=VALUE`);
    const [, key, value] = match;
    if (key === "MIN_FROM_VERSION") {
      if (minFromVersion) throw new Error(`${UPGRADE_CONFIG}: MIN_FROM_VERSION is set twice`);
      minFromVersion = value;
    } else if (UPGRADE_LIST_KEYS.has(key)) {
      const valid =
        key === "RENAMED_ENV"
          ? value.split(":").length === 2 && value.split(":").every((name) => ENV_NAME.test(name))
          : key === "REMOVED_ENV"
            ? ENV_NAME.test(value)
            : value.length > 0;
      if (!valid) throw new Error(`${UPGRADE_CONFIG}:${index + 1}: invalid ${key} value`);
      lists.push([key, value]);
    } else {
      throw new Error(`${UPGRADE_CONFIG}:${index + 1}: unknown key ${key}`);
    }
  }
  if (!SEMVER.test(minFromVersion)) {
    throw new Error(`${UPGRADE_CONFIG}: MIN_FROM_VERSION must be a release version such as 0.3.0`);
  }
  if (compareVersions(minFromVersion, version) >= 0) {
    throw new Error(
      `${UPGRADE_CONFIG}: MIN_FROM_VERSION ${minFromVersion} must be older than ${version}`,
    );
  }
  return { minFromVersion, lists };
}

async function listFiles(dir, prefix = "") {
  const entries = await readdir(join(dir, prefix), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(await listFiles(dir, rel)));
    else files.push(rel);
  }
  return files.sort();
}

/** Builds the UPGRADE manifest that upgrade.sh checks before it changes a deployment. */
export async function buildUpgradeManifest({ bundleDir, version, configText }) {
  const { minFromVersion, lists } = parseUpgradeConfig(configText, version);
  const lines = [
    "FORMAT=1",
    `VERSION=${version}`,
    `IMAGE=ghcr.io/open-rum/openrum:${version}`,
    `MIN_FROM_VERSION=${minFromVersion}`,
    `NOTES_URL=https://github.com/open-rum/openrum/releases/tag/v${version}`,
    "UPGRADE_DOCS_URL=https://openrum.dev/docs/self-hosting/upgrades/",
    ...lists.map(([key, value]) => `${key}=${value}`),
  ];
  for (const rel of await listFiles(bundleDir)) {
    if (rel === "UPGRADE") continue;
    const digest = createHash("sha256")
      .update(await readFile(join(bundleDir, rel)))
      .digest("hex");
    lines.push(`FILE=${digest}  ${rel}`);
  }
  return `${lines.join("\n")}\n`;
}

function bundleReadme(version) {
  return `# OpenRUM Single-Host Docker Compose Bundle (v${version})

This archive contains everything needed to run OpenRUM on a single Linux host with Docker Compose — no source repository required.

Use \`init.sh\` only on an empty Docker Compose project with a reachable daemon. It selects \`openrum-standalone.xml\` and \`CLICKHOUSE_TOPOLOGY=auto\`. Set \`OPENRUM_CLICKHOUSE_CONFIG=openrum-cluster.xml\` before initialization to opt into single-node embedded Keeper. Existing env files without an XML setting still use that legacy layout.

For upgrades and restores, retain the original \`.env.production\`, master key, project name and ClickHouse settings. Never rerun \`init.sh\` or change Docker context between initialization and startup. Backups record the installation ID and layout for restore checks.

## Quick start (bundled Caddy automatic HTTPS)

1. Point your DNS record (for example \`rum.example.com\`) to this host and open TCP 80/443 (and UDP 443).
2. Generate \`.env.production\` (random database passwords, 32-byte \`OPENRUM_MASTER_KEY\`, \`chmod 600\`):

   \`\`\`sh
   ./init.sh --domain rum.example.com
   \`\`\`

   Or run \`./init.sh\` interactively.
3. Start the stack:

   \`\`\`sh
   docker compose --env-file .env.production -f production.compose.yml up -d
   \`\`\`

4. Open \`https://rum.example.com\`. The setup or login page confirms installation. Restrict access until the first administrator has been created.

## Behind an existing reverse proxy (Nginx / Caddy / Traefik / Cloud LB)

1. Generate \`.env.production\` for external proxy mode:

   \`\`\`sh
   ./init.sh --domain rum.example.com --proxy external
   \`\`\`

2. Start OpenRUM without the bundled Caddy container (exposes the unified gateway on \`127.0.0.1:8080\`):

   \`\`\`sh
   docker compose --env-file .env.production -f production.compose.yml -f production.external-proxy.yml up -d
   \`\`\`

3. Proxy \`https://rum.example.com\` to \`http://127.0.0.1:8080\`, forwarding \`Host\`, \`X-Forwarded-Proto\`, and \`X-Forwarded-For\`, and allowing \`16m\` request bodies on \`/api/\`.

## Upgrade

Run the upgrade from this directory. The target bundle checks your settings, backs up PostgreSQL online, replaces managed files and verifies the new version. Keep the original master key. Scripts that compare it with the existing container require Python 3.

\`\`\`sh
./upgrade.sh --to <new-version>
\`\`\`

Add \`--check\` to preview the plan (writes under \`.upgrade/\` without pulling images or restarting services). Use \`--backup-mode full\` to stop the stack and archive the designated Compose volumes. Startup and migrations can interrupt service in either mode.

## Backup and restore

- Back up \`.env.production\` offline in encrypted form immediately: \`OPENRUM_MASTER_KEY\` and database passwords are never stored in PostgreSQL.
- Back up data volumes: \`./backup-production.sh /absolute/path/to/new-backup-dir\`
- Restore to a fresh host: \`./restore-production.sh /absolute/path/to/backup-dir\`

Full documentation: https://openrum.dev/docs/self-hosting/docker-production/
`;
}

export async function packageComposeBundle({ root = defaultRoot, version, outputDir }) {
  if (!version) throw new Error("version is required");
  if (!outputDir) throw new Error("outputDir is required");

  const resolvedRoot = resolve(root);
  const resolvedOut = resolve(outputDir);
  await mkdir(resolvedOut, { recursive: true });

  const stagingParent = await mkdtemp(join(tmpdir(), "openrum-compose-bundle-"));
  const bundleName = `openrum-compose-${version}`;
  const bundleDir = join(stagingParent, bundleName);
  const archivePath = join(resolvedOut, `${bundleName}.tar.gz`);

  try {
    await mkdir(bundleDir, { recursive: true });
    for (const item of BUNDLE_FILES) {
      const sourcePath = join(resolvedRoot, item.src);
      const targetPath = join(bundleDir, item.dst);
      await mkdir(dirname(targetPath), { recursive: true });
      await copyFile(sourcePath, targetPath);
      if (item.executable) {
        await chmod(targetPath, 0o755);
      }
    }

    // Ensure the example env file in the archive pins the packaged version image.
    const envExamplePath = join(bundleDir, ".env.production.example");
    const envExample = await readFile(envExamplePath, "utf8");
    const updatedEnv = envExample.replace(
      /^OPENRUM_IMAGE=.*$/m,
      `OPENRUM_IMAGE=ghcr.io/open-rum/openrum:${version}`,
    );
    await writeFile(envExamplePath, updatedEnv, "utf8");

    await writeFile(join(bundleDir, "README.md"), bundleReadme(version), "utf8");

    const configText = await readFile(join(resolvedRoot, UPGRADE_CONFIG), "utf8");
    await writeFile(
      join(bundleDir, "UPGRADE"),
      await buildUpgradeManifest({ bundleDir, version, configText }),
      "utf8",
    );

    execFileSync("tar", ["-C", stagingParent, "-czf", archivePath, bundleName], {
      stdio: "inherit",
    });
    return archivePath;
  } finally {
    await rm(stagingParent, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  let version = "";
  let outputDir = "release-artifacts";
  let root = defaultRoot;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--version") version = argv[++i] ?? "";
    else if (arg === "--output-dir") outputDir = argv[++i] ?? "";
    else if (arg === "--root") root = argv[++i] ?? "";
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return { version, outputDir, root };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const archivePath = await packageComposeBundle(args);
  console.log(`Packaged ${archivePath}`);
}
