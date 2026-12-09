import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const docsRoot = join(root, "apps/site/src/content/docs/docs");
const repositoryOutput = join(docsRoot, "repository");

/** @type {Array<[string, string, string, string]>} */
const publicGuides = [
  [
    "self-hosting/upgrades",
    "Upgrades",
    "Upgrade OpenRUM services, schema and dependencies safely.",
    "docs/operations/upgrades.md",
  ],
  [
    "self-hosting/backup-restore",
    "Backup and restore",
    "Protect control-plane state, events and optional Source Map Artifacts.",
    "docs/operations/backup-restore.md",
  ],
  [
    "self-hosting/security/threat-model",
    "Threat model",
    "Trust boundaries, threats, controls and residual risks for a public Instance.",
    "docs/security/threat-model.md",
  ],
];

function stripLeadingHeading(body) {
  return body.replace(/^# .+\n/, "");
}

await rm(repositoryOutput, { recursive: true, force: true });

for (const [route, title, description, source] of publicGuides) {
  const target = join(docsRoot, `${route}.md`);
  await mkdir(dirname(target), { recursive: true });
  const body = await readFile(join(root, source), "utf8");
  await writeFile(
    target,
    `---\ntitle: ${title}\ndescription: ${description}\n---\n\n> Canonical source: \`${source}\`. Edit the repository file; this page is generated during \`pnpm site:build\`.\n\n${stripLeadingHeading(body)}\n`,
  );
}
