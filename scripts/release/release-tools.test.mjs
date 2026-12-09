import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { packageComposeBundle } from "./package-compose.mjs";
import {
  extractSummary,
  prependSummary,
  releasedTags,
  withSummary,
  workflowFor,
} from "./release-summary.mjs";
import { RELEASE_TARGETS, incrementSemver, isValidSemver, resolveVersion } from "./targets.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const statusScript = join(root, "scripts/release/status.mjs");

function writeFixtureFile(baseDir, relPath, content) {
  const fullPath = join(baseDir, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
}

function createRepoFixture(version = "0.1.3") {
  const dir = mkdtempSync(join(tmpdir(), "openrum-release-fixture-"));

  writeFixtureFile(
    dir,
    "deploy/helm/openrum/Chart.yaml",
    `apiVersion: v2\nname: openrum\nversion: ${version}\nappVersion: "${version}"\n`,
  );
  writeFixtureFile(
    dir,
    "deploy/helm/openrum/values.yaml",
    `image:\n  repository: ghcr.io/open-rum/openrum\n  tag: "${version}"\n`,
  );
  writeFixtureFile(
    dir,
    "deploy/compose/.env.production.example",
    `OPENRUM_DOMAIN=\nOPENRUM_IMAGE=ghcr.io/open-rum/openrum:${version}\n`,
  );
  writeFixtureFile(
    dir,
    "packages/browser-sdk/package.json",
    JSON.stringify({ name: "@openrum/browser", version }, null, 2) + "\n",
  );
  writeFixtureFile(
    dir,
    "packages/browser-sdk/src/transport/sender.ts",
    `const SDK_VERSION = "${version}";\n`,
  );
  writeFixtureFile(
    dir,
    "packages/protocol/src/dsn.ts",
    `export const OPENRUM_BROWSER_SDK_VERSION = "${version}";\n`,
  );
  writeFixtureFile(
    dir,
    "services/api/internal/handlers/browser_sdk.go",
    [
      "package handlers",
      "const (",
      `\tBrowserSDKVersion          = "${version}"`,
      `\tBrowserSDKPublicPath       = "/sdk/browser/${version}/openrum.min.js"`,
      `\tBrowserSDKLegacyPublicPath = "/api/v1/sdk/browser/${version}/openrum.min.js"`,
      ")",
      "",
    ].join("\n"),
  );
  writeFixtureFile(
    dir,
    "apps/web/src/features/onboarding/onboarding.test.tsx",
    `expect(html).toContain('src="https://rum.example.com/sdk/browser/${version}/openrum.min.js"');\n`,
  );
  writeFixtureFile(
    dir,
    "packages/sourcemap/package.json",
    JSON.stringify({ name: "@openrum/sourcemap", version }, null, 2) + "\n",
  );
  writeFixtureFile(
    dir,
    "packages/cli/package.json",
    JSON.stringify({ name: "@openrum/cli", version }, null, 2) + "\n",
  );

  for (const path of [
    "apps/site/src/content/docs/docs/getting-started/production-deployment/install.mdx",
    "apps/site/src/content/docs/zh/docs/getting-started/production-deployment/install.mdx",
    "apps/site/src/content/docs/docs/self-hosting/overview.mdx",
    "apps/site/src/content/docs/zh/docs/self-hosting/overview.mdx",
    "apps/site/src/content/docs/docs/self-hosting/docker-production.mdx",
    "apps/site/src/content/docs/zh/docs/self-hosting/docker-production.mdx",
    "apps/site/src/content/docs/docs/self-hosting/docker-configuration.mdx",
    "apps/site/src/content/docs/zh/docs/self-hosting/docker-configuration.mdx",
    "apps/site/src/content/docs/docs/self-hosting/kubernetes.md",
    "apps/site/src/content/docs/zh/docs/self-hosting/kubernetes.md",
    "apps/site/src/content/docs/docs/self-hosting/email.mdx",
    "apps/site/src/content/docs/zh/docs/self-hosting/email.mdx",
  ]) {
    writeFixtureFile(dir, path, `helm install --version ${version}\n`);
  }

  for (const path of [
    "README.md",
    "README.zh-CN.md",
    "packages/browser-sdk/README.md",
    "apps/site/src/content/docs/docs/sdk/browser/index.mdx",
    "apps/site/src/content/docs/zh/docs/sdk/browser/index.mdx",
    "apps/site/src/content/docs/docs/sdk/browser/react.mdx",
    "apps/site/src/content/docs/zh/docs/sdk/browser/react.mdx",
    "apps/site/src/content/docs/docs/sdk/browser/vue.mdx",
    "apps/site/src/content/docs/zh/docs/sdk/browser/vue.mdx",
    "apps/site/src/content/docs/docs/sdk/browser/nextjs.mdx",
    "apps/site/src/content/docs/zh/docs/sdk/browser/nextjs.mdx",
    "apps/site/src/content/docs/docs/sdk/browser/astro.mdx",
    "apps/site/src/content/docs/zh/docs/sdk/browser/astro.mdx",
    "apps/site/src/content/docs/docs/sdk/browser/tanstack-router.mdx",
    "apps/site/src/content/docs/zh/docs/sdk/browser/tanstack-router.mdx",
    "apps/site/src/content/docs/docs/reference/sdk-options.md",
    "apps/site/src/content/docs/zh/docs/reference/sdk-options.md",
    "apps/site/src/content/docs/docs/reference/http-api.md",
    "apps/site/src/content/docs/zh/docs/reference/http-api.md",
  ]) {
    writeFixtureFile(dir, path, `appliesTo: "@openrum/browser ${version}"\n`);
  }

  for (const path of [
    "apps/site/src/content/docs/docs/reference/cli.md",
    "apps/site/src/content/docs/zh/docs/reference/cli.md",
  ]) {
    writeFixtureFile(dir, path, `appliesTo: "@openrum/cli ${version}"\n`);
  }

  return dir;
}

function initGitRepo(dir, version = "0.1.3") {
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  const git = (...args) => execFileSync("git", args, { cwd: dir, env, stdio: "pipe" });
  git("init");
  git("add", ".");
  git("commit", "-m", "chore: initial release");
  git("tag", "-a", `v${version}`, "-m", `OpenRUM v${version}`);
  git("tag", "-a", `browser-v${version}`, "-m", `@openrum/browser ${version}`);
  git("tag", "-a", `sourcemap-v${version}`, "-m", `@openrum/sourcemap ${version}`);
  git("tag", "-a", `cli-v${version}`, "-m", `@openrum/cli ${version}`);
  return git;
}

test("semver helpers validate and increment versions", () => {
  assert.equal(isValidSemver("0.1.4"), true);
  assert.equal(isValidSemver("0.2.0-alpha.1"), true);
  assert.equal(isValidSemver("v0.1.4"), false);
  assert.equal(incrementSemver("0.1.3", "patch"), "0.1.4");
  assert.equal(incrementSemver("0.1.3", "minor"), "0.2.0");
  assert.equal(incrementSemver("0.1.3", "major"), "1.0.0");
  assert.equal(resolveVersion("0.1.3", "patch"), "0.1.4");
  assert.equal(resolveVersion("0.1.3", "0.2.0-beta.1"), "0.2.0-beta.1");
  assert.throws(() => resolveVersion("0.1.3", "latest"), /Invalid version/);
});

test("release:status reports clean, changed and pending-tag targets", () => {
  const dir = createRepoFixture("0.1.3");
  const git = initGitRepo(dir, "0.1.3");

  // Clean state right after tagging
  let result = spawnSync(process.execPath, [statusScript, "--root", dir, "--json"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  let payload = JSON.parse(result.stdout);
  for (const item of payload.targets) {
    assert.equal(item.state, "clean");
    assert.equal(item.commitCount, 0);
  }

  // Modify only packages/cli -> only cli should report changes
  writeFixtureFile(dir, "packages/cli/src/openrum.ts", "export const cli = 1;\n");
  git("add", "packages/cli/src/openrum.ts");
  git("commit", "-m", "fix(cli): improve help text");

  result = spawnSync(process.execPath, [statusScript, "--root", dir, "--json"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  payload = JSON.parse(result.stdout);
  const byId = Object.fromEntries(payload.targets.map((item) => [item.id, item]));
  assert.equal(byId.cli.state, "changes");
  assert.equal(byId.cli.suggestedVersion, "0.1.4");
  assert.equal(byId.cli.commitCount, 1);
  assert.equal(byId.product.state, "clean");
  assert.equal(byId.browser.state, "clean");
  assert.equal(byId.sourcemap.state, "clean");

  // Bump cli manifest without tagging -> cli reports pending-tag
  writeFixtureFile(
    dir,
    "packages/cli/package.json",
    JSON.stringify({ name: "@openrum/cli", version: "0.1.4" }, null, 2) + "\n",
  );
  result = spawnSync(process.execPath, [statusScript, "--root", dir, "--json"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  payload = JSON.parse(result.stdout);
  assert.equal(payload.targets.find((item) => item.id === "cli")?.state, "pending-tag");
});

test("release-please keeps the existing tags and every annotated version in step", () => {
  const config = JSON.parse(readFileSync(join(root, "release-please-config.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(root, ".release-please-manifest.json"), "utf8"));
  const expectedTags = {
    ".": "v",
    "packages/browser-sdk": "browser-v",
    "packages/sourcemap": "sourcemap-v",
    "packages/cli": "cli-v",
  };
  assert.deepEqual(Object.keys(config.packages).sort(), Object.keys(expectedTags).sort());

  for (const [path, prefix] of Object.entries(expectedTags)) {
    const pkg = { ...config, ...config.packages[path] };
    const tagPrefix = `${pkg["include-component-in-tag"] ? `${pkg.component}${pkg["tag-separator"]}` : ""}${pkg["include-v-in-tag"] ? "v" : ""}`;
    assert.equal(tagPrefix, prefix, `${path} tag prefix`);
    const target = RELEASE_TARGETS.find((item) => item.tagPrefix === prefix);
    assert.ok(target, `no release target uses ${prefix}`);

    const version = manifest[path];
    if (path !== ".") {
      assert.equal(
        JSON.parse(readFileSync(join(root, path, "package.json"), "utf8")).version,
        version,
        `${path}/package.json`,
      );
    }
    // The generic updater rewrites the first version on an annotated line, or on each line
    // between start and end markers. A file without markers would silently keep its old version.
    for (const { path: file } of pkg["extra-files"] ?? []) {
      const source = readFileSync(
        join(root, file.startsWith("/") ? file : join(path, file)),
        "utf8",
      );
      const lines = source.split("\n");
      let inBlock = false;
      let annotated = 0;
      for (const line of lines) {
        if (/x-release-please-start-version/.test(line)) inBlock = true;
        else if (/x-release-please-end/.test(line)) inBlock = false;
        else if (inBlock || /x-release-please-version/.test(line)) {
          const found = line.match(/\d+\.\d+\.\d+(?:-[\w.]+)?/)?.[0];
          if (!found) continue;
          annotated += 1;
          assert.equal(found, version, `${file}: ${line.trim()}`);
        }
      }
      assert.ok(annotated > 0, `${file} has no x-release-please annotation`);
    }
  }
});

test("release summaries survive a regenerated release pull request and lead the release", () => {
  const { "pull-request-header": header } = JSON.parse(
    readFileSync(join(root, "release-please-config.json"), "utf8"),
  );
  const generated = `${header}\n---\n\n\n## [0.3.2](https://example.test) (2026-12-10)\n\n### Bug Fixes\n\n* fix a thing\n\n---\nfooter`;
  assert.equal(extractSummary(generated), "");

  const summary = "Fixes sign-in.\n\n修复登录问题。";
  const edited = `${summary}\r\n\r\n${generated.replaceAll("\n", "\r\n")}`;
  assert.equal(extractSummary(edited), summary);

  // release-please overwrote the description: the saved summary goes back above its header,
  // once, and a body that still carries it is left alone.
  const restored = withSummary(generated, summary);
  assert.equal(extractSummary(restored), summary);
  assert.ok(restored.endsWith(generated));
  assert.equal(withSummary(restored, summary), restored);
  assert.equal(withSummary(generated, ""), generated);

  const notes = "### Bug Fixes\n\n* fix a thing";
  assert.equal(prependSummary(notes, summary), `${summary}\n\n${notes}`);
  assert.equal(prependSummary(prependSummary(notes, summary), summary), `${summary}\n\n${notes}`);
});

test("released tags start their publish workflows with npm packages before the product", () => {
  const outputs = {
    paths_released: JSON.stringify([".", "packages/cli", "packages/browser-sdk"]),
    tag_name: "v0.4.0",
    prNumber: 70,
    "packages/cli--tag_name": "cli-v0.2.1",
    "packages/cli--prNumber": 71,
    "packages/browser-sdk--tag_name": "browser-v0.3.0",
    "packages/browser-sdk--prNumber": 72,
  };
  assert.deepEqual(releasedTags(outputs), [
    { tag: "browser-v0.3.0", pr: 72 },
    { tag: "cli-v0.2.1", pr: 71 },
    { tag: "v0.4.0", pr: 70 },
  ]);
  assert.deepEqual(releasedTags({}), []);
  assert.equal(workflowFor("v0.4.0"), "release.yml");
  assert.equal(workflowFor("browser-v0.3.0"), "publish-sdk.yml");
  assert.equal(workflowFor("sourcemap-v0.2.1"), "publish-tools.yml");
  assert.equal(workflowFor("cli-v0.2.1"), "publish-tools.yml");
});

test("deploy/compose/init.sh validates POSIX syntax and generates chmod 600 production env files", () => {
  const initScript = join(root, "deploy/compose/init.sh");
  const syntax = spawnSync("sh", ["-n", initScript], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);

  const workDir = mkdtempSync(join(tmpdir(), "openrum-init-test-"));
  try {
    const outFile = join(workDir, ".env.production");
    const first = spawnSync(initScript, ["--domain", "rum.example.com", "--output", outFile], {
      encoding: "utf8",
    });
    assert.equal(first.status, 0, first.stderr);
    assert.equal(statSync(outFile).mode & 0o777, 0o600);

    const content = readFileSync(outFile, "utf8");
    const entries = Object.fromEntries(
      content
        .split("\n")
        .filter((line) => line && !line.startsWith("#"))
        .map((line) => {
          const index = line.indexOf("=");
          return [line.slice(0, index), line.slice(index + 1)];
        }),
    );
    assert.equal(entries.OPENRUM_DOMAIN, "rum.example.com");
    assert.match(entries.OPENRUM_IMAGE, /^ghcr\.io\/open-rum\/openrum:/);
    assert.match(entries.POSTGRES_PASSWORD, /^[0-9a-f]{48}$/);
    assert.match(entries.CLICKHOUSE_PASSWORD, /^[0-9a-f]{48}$/);
    assert.equal(Buffer.from(entries.OPENRUM_MASTER_KEY, "base64").length, 32);
    assert.equal("BOOTSTRAP_TOKEN" in entries, false);

    // Refuses to overwrite existing file without --force.
    const refused = spawnSync(initScript, ["--domain", "rum.example.com", "--output", outFile], {
      encoding: "utf8",
    });
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /already exists/);

    // External proxy mode with --force overwrites and records optional proxy settings.
    const external = spawnSync(
      initScript,
      [
        "--domain",
        "rum.example.com",
        "--proxy",
        "external",
        "--http-port",
        "8090",
        "--trusted-proxies",
        "127.0.0.1,10.0.0.0/8",
        "--output",
        outFile,
        "--force",
      ],
      { encoding: "utf8" },
    );
    assert.equal(external.status, 0, external.stderr);
    assert.match(external.stdout, /production\.external-proxy\.yml/);
    const updated = readFileSync(outFile, "utf8");
    assert.match(updated, /^OPENRUM_HTTP_PORT=8090$/m);
    assert.match(updated, /^INGEST_TRUSTED_PROXIES=127\.0\.0\.1,10\.0\.0\.0\/8$/m);

    // Rejects invalid domains containing scheme or path.
    const badDomain = spawnSync(
      initScript,
      ["--domain", "https://rum.example.com", "--output", join(workDir, ".env.bad")],
      { encoding: "utf8" },
    );
    assert.notEqual(badDomain.status, 0);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("packageComposeBundle creates a standalone tarball without source files", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "openrum-bundle-test-"));
  try {
    const archivePath = await packageComposeBundle({
      root,
      version: "0.2.0",
      outputDir: outDir,
    });
    const listing = execFileSync("tar", ["-tzf", archivePath], { encoding: "utf8" })
      .trim()
      .split("\n");
    for (const expected of [
      "openrum-compose-0.2.0/production.compose.yml",
      "openrum-compose-0.2.0/production.external-proxy.yml",
      "openrum-compose-0.2.0/production.Caddyfile",
      "openrum-compose-0.2.0/clickhouse/config.d/openrum-cluster.xml",
      "openrum-compose-0.2.0/clickhouse/config.d/openrum-standalone.xml",
      "openrum-compose-0.2.0/.env.production.example",
      "openrum-compose-0.2.0/init.sh",
      "openrum-compose-0.2.0/backup-production.sh",
      "openrum-compose-0.2.0/restore-production.sh",
      "openrum-compose-0.2.0/README.md",
    ]) {
      assert.ok(listing.includes(expected), `missing ${expected} in bundle: ${listing.join(", ")}`);
    }
    assert.equal(
      listing.some((entry) => entry.includes("Dockerfile") || entry.includes("services/")),
      false,
    );
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("Helm chart derives publicBaseURL, aligns managed secrets, and renders optional kafkaInit", () => {
  const chartDir = join(root, "deploy/helm/openrum");
  const valuesYaml = readFileSync(join(chartDir, "values.yaml"), "utf8");
  const minimalYaml = readFileSync(join(chartDir, "values.minimal.yaml"), "utf8");
  const deploymentsYaml = readFileSync(join(chartDir, "templates/deployments.yaml"), "utf8");

  assert.doesNotMatch(valuesYaml, /BOOTSTRAP_TOKEN|bootstrapToken/);
  assert.doesNotMatch(deploymentsYaml, /BOOTSTRAP_TOKEN|bootstrapToken/);
  assert.match(valuesYaml, /^\s*publicBaseURL:\s*""$/m);
  assert.match(valuesYaml, /^\s*enabled:\s*null$/m);
  assert.match(valuesYaml, /^kafkaInit:\n[\s\S]*?^\s+enabled:\s*false$/m);
  assert.match(minimalYaml, /kafkaBrokers:/);
  assert.match(minimalYaml, /existingSecret:/);

  const helmCheck = spawnSync("helm", ["version", "--short"], { encoding: "utf8" });
  if (helmCheck.status !== 0) {
    return;
  }

  const lint = spawnSync("helm", ["lint", chartDir], { encoding: "utf8" });
  assert.equal(lint.status, 0, lint.stderr || lint.stdout);

  // Minimal values derive PUBLIC_BASE_URL from ingress.host and omit OPENRUM_ALLOW_MANAGED_SECRETS.
  const minimalConfigMap = spawnSync(
    "helm",
    [
      "template",
      "openrum",
      chartDir,
      "-f",
      join(chartDir, "values.minimal.yaml"),
      "-s",
      "templates/configmap.yaml",
    ],
    { encoding: "utf8" },
  );
  assert.equal(minimalConfigMap.status, 0, minimalConfigMap.stderr);
  assert.match(minimalConfigMap.stdout, /PUBLIC_BASE_URL: "https:\/\/rum\.example\.com"/);
  assert.match(minimalConfigMap.stdout, /CLICKHOUSE_TOPOLOGY: "auto"/);
  assert.match(minimalConfigMap.stdout, /CLICKHOUSE_CLUSTER: "openrum_cluster"/);
  assert.match(
    minimalConfigMap.stdout,
    /INGEST_BASE_URL: "http:\/\/openrum-openrum-ingest\/ingest"/,
  );
  assert.doesNotMatch(minimalConfigMap.stdout, /OPENRUM_ALLOW_MANAGED_SECRETS:/);

  // Explicit publicBaseURL, ClickHouse topology/cluster, and managedSecrets.enabled=false are respected.
  const explicitConfigMap = spawnSync(
    "helm",
    [
      "template",
      "openrum",
      chartDir,
      "--set",
      "config.publicBaseURL=https://custom.example.com",
      "--set",
      "config.managedSecrets.enabled=false",
      "--set",
      "config.clickhouse.topology=shared",
      "--set",
      "config.clickhouse.cluster=custom_cluster",
      "-s",
      "templates/configmap.yaml",
    ],
    { encoding: "utf8" },
  );
  assert.equal(explicitConfigMap.status, 0, explicitConfigMap.stderr);
  assert.match(explicitConfigMap.stdout, /PUBLIC_BASE_URL: "https:\/\/custom\.example\.com"/);
  assert.match(explicitConfigMap.stdout, /OPENRUM_ALLOW_MANAGED_SECRETS: "false"/);
  assert.match(explicitConfigMap.stdout, /CLICKHOUSE_TOPOLOGY: "shared"/);
  assert.match(explicitConfigMap.stdout, /CLICKHOUSE_CLUSTER: "custom_cluster"/);

  const migrateJob = spawnSync(
    "helm",
    [
      "template",
      "openrum",
      chartDir,
      "--set",
      "config.clickhouse.topology=standalone",
      "--set",
      "config.clickhouse.cluster=analytics",
      "-s",
      "templates/migrate-job.yaml",
    ],
    { encoding: "utf8" },
  );
  assert.equal(migrateJob.status, 0, migrateJob.stderr);
  assert.match(migrateJob.stdout, /name: CLICKHOUSE_TOPOLOGY\n\s+value: "standalone"/);
  assert.match(migrateJob.stdout, /name: CLICKHOUSE_CLUSTER\n\s+value: "analytics"/);

  // Missing publicBaseURL when ingress is disabled fails template rendering.
  const missingURL = spawnSync(
    "helm",
    ["template", "openrum", chartDir, "--set", "ingress.enabled=false"],
    { encoding: "utf8" },
  );
  assert.notEqual(missingURL.status, 0);
  assert.match(missingURL.stderr, /config\.publicBaseURL is required/);

  // kafkaInit hook renders only when explicitly enabled.
  const defaultAll = spawnSync("helm", ["template", "openrum", chartDir], { encoding: "utf8" });
  assert.equal(defaultAll.status, 0, defaultAll.stderr);
  assert.doesNotMatch(defaultAll.stdout, /kafka-init/);
  assert.doesNotMatch(defaultAll.stdout, /BOOTSTRAP_TOKEN/);

  const withKafkaInit = spawnSync(
    "helm",
    [
      "template",
      "openrum",
      chartDir,
      "--set",
      "kafkaInit.enabled=true",
      "-s",
      "templates/kafka-init-job.yaml",
    ],
    { encoding: "utf8" },
  );
  assert.equal(withKafkaInit.status, 0, withKafkaInit.stderr);
  assert.match(withKafkaInit.stdout, /"helm\.sh\/hook": pre-install/);
  assert.match(withKafkaInit.stdout, /kafka-topics\.sh/);
  assert.match(withKafkaInit.stdout, /rum-events-v1/);
});
