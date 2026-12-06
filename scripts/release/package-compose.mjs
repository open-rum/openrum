// Packages the standalone single-host Docker Compose bundle attached to GitHub Releases.
// Keeps only runtime deployment files (no source tree) and writes a concise bundle README.
import { execFileSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const defaultRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");

export const BUNDLE_FILES = [
  { src: "deploy/compose/production.compose.yml", dst: "production.compose.yml" },
  { src: "deploy/compose/production.external-proxy.yml", dst: "production.external-proxy.yml" },
  { src: "deploy/compose/production.Caddyfile", dst: "production.Caddyfile" },
  { src: "deploy/compose/nginx.conf", dst: "nginx.conf" },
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
];

function bundleReadme(version) {
  return `# OpenRUM Single-Host Docker Compose Bundle (v${version})

This archive contains everything needed to run OpenRUM on a single Linux host with Docker Compose — no source repository required.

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

4. Open \`https://rum.example.com/setup\` to create the first administrator account and configure optional SMTP email or object storage in the Console.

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

## Backup and restore

- Back up \`.env.production\` offline in encrypted form immediately: \`OPENRUM_MASTER_KEY\` and database passwords are never stored in PostgreSQL.
- Back up data volumes: \`./backup-production.sh /absolute/path/to/new-backup-dir\`
- Restore to a fresh host: \`./restore-production.sh /absolute/path/to/backup-dir\`

Full documentation: https://openrum.netlify.app/docs/self-hosting/docker-production/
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
