import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { packageComposeBundle, parseUpgradeConfig } from "./package-compose.mjs";
import { checkMarkedFile, checkVersions } from "./check-versions.mjs";
import { RELEASE_TARGETS, incrementSemver, isValidSemver, resolveVersion } from "./targets.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const versions = JSON.parse(readFileSync(join(root, "versions.json"), "utf8"));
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
    "packages/react-native-sdk/package.json",
    JSON.stringify({ name: "@openrum/react-native", version }, null, 2) + "\n",
  );
  writeFixtureFile(
    dir,
    "packages/react-native-sdk/src/transport.ts",
    `export const SDK_VERSION = "${version}"; // versions.json:reactNative\n`,
  );
  writeFixtureFile(
    dir,
    "packages/wechat-miniprogram-sdk/package.json",
    JSON.stringify({ name: "@openrum/wechat-miniprogram", version }, null, 2) + "\n",
  );
  writeFixtureFile(
    dir,
    "packages/wechat-miniprogram-sdk/src/transport.ts",
    `export const SDK_VERSION = "${version}"; // versions.json:wechatMiniProgram\n`,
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
  git("tag", "-a", `react-native-v${version}`, "-m", `@openrum/react-native ${version}`);
  git(
    "tag",
    "-a",
    `wechat-miniprogram-v${version}`,
    "-m",
    `@openrum/wechat-miniprogram ${version}`,
  );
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
  assert.equal(byId["react-native"].state, "clean");
  assert.equal(byId["wechat-miniprogram"].state, "clean");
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

test("versions.json agrees with every package and marked version in the repository", async () => {
  assert.deepEqual(await checkVersions(root), []);
});

test("check-versions catches a stale marked line, a missing marker and an unclosed block", () => {
  const versions = {
    openrum: "0.4.0",
    browser: "0.3.0",
    reactNative: "0.1.0",
    wechatMiniProgram: "0.1.0",
    sourcemap: "0.2.0",
    cli: "0.2.0",
  };
  assert.deepEqual(
    checkMarkedFile(
      "Chart.yaml",
      'version: 0.4.0 # versions.json:openrum\nappVersion: "0.3.1" # versions.json:openrum\n',
      versions,
    ),
    ["Chart.yaml:2: 0.3.1 should be openrum 0.4.0 from versions.json"],
  );
  const block = [
    "<!-- versions.json:browser start -->",
    '<script src="http://127.0.0.1:4173/sdk/browser/0.3.0/openrum.min.js"></script>',
    "",
    "<!-- versions.json:end -->",
  ].join("\n");
  assert.deepEqual(checkMarkedFile("README.md", block, versions), []);
  assert.deepEqual(checkMarkedFile("README.md", block.replace("0.3.0", "0.2.0"), versions), [
    "README.md:2: 0.2.0 should be browser 0.3.0 from versions.json",
  ]);
  assert.deepEqual(checkMarkedFile("dsn.ts", 'export const V = "0.3.0";\n', versions), [
    "dsn.ts: no line is marked with versions.json:<key>",
  ]);
  assert.deepEqual(
    checkMarkedFile("go.go", '// versions.json:browser start\nconst V = "0.3.0"\n', versions),
    ["go.go: versions.json:browser start without an end"],
  );
});

test("deploy/compose/init.sh validates POSIX syntax and generates chmod 600 production env files", () => {
  const initScript = join(root, "deploy/compose/init.sh");
  const syntax = spawnSync("sh", ["-n", initScript], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);

  const workDir = mkdtempSync(join(tmpdir(), "openrum-init-test-"));
  try {
    const outFile = join(workDir, ".env.production");
    const localInit = join(workDir, "init.sh");
    copyFileSync(initScript, localInit);
    copyFileSync(
      join(dirname(initScript), ".env.production.example"),
      join(workDir, ".env.production.example"),
    );
    for (const xml of ["openrum-cluster.xml", "openrum-standalone.xml"]) {
      writeFixtureFile(workDir, "clickhouse/config.d/" + xml, "");
    }
    writeFileSync(
      join(workDir, "docker"),
      `#!/bin/sh
set -eu
project=\${COMPOSE_PROJECT_NAME:-openrum-production}
case "$1" in
  compose)
    [ "$FAIL" != config ] || exit 1
    echo "name: $project"
    echo volumes:
    [ "$FAIL" != incomplete ] || exit 0
    for key in postgres-data clickhouse-data clickhouse-logs redis-data kafka-data caddy-data caddy-config; do
      echo "  $key:"
      echo "    name: \${project}_$key"
    done ;;
  ps)
    [ "$*" = "ps -aq --filter label=com.docker.compose.project=$project" ] || exit 2
    [ "$FAIL" != ps ] || exit 1
    [ "$FAIL" != stopped ] || echo container ;;
  volume)
    [ "$FAIL" != volumes ] || exit 1
    if [ "$*" = "volume ls -q --filter label=com.docker.compose.project=$project" ]; then
      [ "$FAIL" != labelled ] || echo other-name
    elif [ "$*" = "volume ls -q" ]; then
      [ "$FAIL" != list ] || exit 1
      echo unrelated_clickhouse-data
      echo "$VOLUME"
    else exit 2
    fi ;;
  *) exit 2 ;;
esac
`,
      { mode: 0o755 },
    );
    const run = (args = [], overrides = {}) =>
      spawnSync(localInit, ["--domain", "rum.example.com", ...args], {
        encoding: "utf8",
        env: { PATH: workDir + ":" + process.env.PATH, FAIL: "", VOLUME: "", ...overrides },
      });
    const first = run();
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
    assert.equal(entries.OPENRUM_PROXY, "caddy");
    assert.match(entries.OPENRUM_IMAGE, /^ghcr\.io\/open-rum\/openrum:/);
    assert.match(entries.POSTGRES_PASSWORD, /^[0-9a-f]{48}$/);
    assert.match(entries.CLICKHOUSE_PASSWORD, /^[0-9a-f]{48}$/);
    assert.equal(Buffer.from(entries.OPENRUM_MASTER_KEY, "base64").length, 32);
    assert.equal("BOOTSTRAP_TOKEN" in entries, false);

    assert.equal(entries.OPENRUM_CLICKHOUSE_CONFIG, "openrum-standalone.xml");
    assert.equal(entries.CLICKHOUSE_TOPOLOGY, "auto");
    assert.match(entries.OPENRUM_INSTALL_ID, /^[0-9a-f]{48}$/);
    assert(!first.stdout.includes(entries.OPENRUM_MASTER_KEY));
    const other = join(workDir, "alternate.env");
    for (const args of [[], ["--force"], ["--output", other]]) {
      assert.notEqual(run(args).status, 0);
      assert.equal(readFileSync(outFile, "utf8"), content);
      assert(!existsSync(other));
    }
    rmSync(outFile);
    for (const FAIL of ["config", "incomplete", "ps", "stopped", "volumes", "labelled", "list"]) {
      assert.notEqual(run([], { FAIL }).status, 0, FAIL);
      assert(!existsSync(outFile));
    }
    for (const overrides of [
      { VOLUME: "openrum-production_clickhouse-data" },
      { COMPOSE_PROJECT_NAME: "custom", VOLUME: "custom_postgres-data" },
      { OPENRUM_MASTER_KEY: "original" },
      { OPENRUM_CLICKHOUSE_CONFIG: "invalid" },
      { OPENRUM_CLICKHOUSE_CONFIG: "openrum-cluster.xml", CLICKHOUSE_TOPOLOGY: "standalone" },
    ]) {
      assert.notEqual(run([], overrides).status, 0);
      assert(!existsSync(outFile));
    }
    assert.notEqual(run(["--force"]).status, 0);
    assert(!existsSync(outFile));
    const legacy =
      "OPENRUM_MASTER_KEY=old-master\nPOSTGRES_PASSWORD=old\nCLICKHOUSE_PASSWORD=old\n";
    writeFileSync(outFile, legacy);
    for (const args of [[], ["--force"], ["--output", other, "--force"]]) {
      assert.notEqual(run(args).status, 0);
      assert.equal(readFileSync(outFile, "utf8"), legacy);
      assert(!existsSync(other));
    }
    rmSync(outFile);
    for (const [topology, xml] of [
      ["standalone", "openrum-standalone.xml"],
      ["replicated", "openrum-cluster.xml"],
    ]) {
      const custom = run([], { CLICKHOUSE_TOPOLOGY: topology });
      assert.equal(custom.status, 0, custom.stderr);
      const saved = readFileSync(outFile, "utf8");
      assert(saved.includes(`CLICKHOUSE_TOPOLOGY=${topology}\n`));
      assert(saved.includes(`OPENRUM_CLICKHOUSE_CONFIG=${xml}\n`));
      rmSync(outFile);
    }
    const explicit = run(["--output", other], {
      OPENRUM_CLICKHOUSE_CONFIG: "openrum-cluster.xml",
      COMPOSE_PROJECT_NAME: "custom",
    });
    assert.equal(explicit.status, 0, explicit.stderr);
    assert.match(readFileSync(other, "utf8"), /^OPENRUM_CLICKHOUSE_CONFIG=openrum-cluster\.xml$/m);
    assert.match(readFileSync(other, "utf8"), /^COMPOSE_PROJECT_NAME=custom$/m);
    assert.notEqual(run(["--output", other, "--force"]).status, 0);
    assert.match(readFileSync(other, "utf8"), /^COMPOSE_PROJECT_NAME=custom$/m);
    const external = run([
      "--proxy",
      "external",
      "--http-port",
      "8090",
      "--trusted-proxies",
      "127.0.0.1,10.0.0.0/8",
    ]);
    assert.equal(external.status, 0, external.stderr);
    assert.match(external.stdout, /production\.external-proxy\.yml/);
    const updated = readFileSync(outFile, "utf8");
    assert.match(updated, /^OPENRUM_CLICKHOUSE_CONFIG=openrum-standalone\.xml$/m);
    assert.match(updated, /^OPENRUM_PROXY=external$/m);
    assert.match(updated, /^OPENRUM_HTTP_PORT=8090$/m);
    assert.match(updated, /^INGEST_TRUSTED_PROXIES=127\.0\.0\.1,10\.0\.0\.0\/8$/m);

    // Rejects invalid domains containing scheme or path.
    const badDomain = run([
      "--domain",
      "https://rum.example.com",
      "--output",
      join(workDir, ".env.bad"),
    ]);
    assert.notEqual(badDomain.status, 0);
    assert.match(badDomain.stderr, /invalid domain/);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("both single-host brokers store their KRaft logs on the Kafka data volume", () => {
  for (const name of ["docker-compose.yml", "production.compose.yml"]) {
    const yaml = readFileSync(join(root, "deploy/compose", name), "utf8");
    const kafka = yaml.match(/^  kafka:\n([\s\S]+?)(?=^  \S|^\S)/m)?.[1];
    assert.ok(kafka, `missing kafka service in ${name}`);
    const target = kafka.match(/kafka-data:([^\s,\]]+)/)?.[1];
    assert.equal(target, "/var/lib/kafka/data");
    assert.equal(kafka.match(/^      KAFKA_LOG_DIRS: (.+)$/m)?.[1], target);
    assert.match(kafka, /^      CLUSTER_ID: 5L6g3nShT-eMCtK--X86sw$/m);
  }
});

test("production backup and restore script scenarios", () => {
  execFileSync("bash", [join(root, "scripts/release/compose-backup.test.sh")]);
});

test("production upgrade script scenarios", () => {
  execFileSync("bash", [join(root, "scripts/release/compose-upgrade.test.sh")]);
});

test("backup, restore and upgrade resolve Compose files with identical code", () => {
  const resolver = (name) => {
    const source = readFileSync(join(root, "deploy/compose", name), "utf8");
    const body = source.match(/^resolve_compose\(\) \{\n[\s\S]*?^\}$/m)?.[0];
    assert.ok(body, `missing resolve_compose in ${name}`);
    return body;
  };
  const backup = resolver("backup-production.sh");
  assert.equal(resolver("restore-production.sh"), backup);
  assert.equal(resolver("upgrade.sh"), backup);
});

test("deployment scripts pass bash -n and ShellCheck when it is installed", () => {
  const scripts = ["backup-production.sh", "restore-production.sh", "upgrade.sh"].map((name) =>
    join(root, "deploy/compose", name),
  );
  for (const script of scripts) execFileSync("bash", ["-n", script]);
  execFileSync("sh", ["-n", join(root, "deploy/compose/init.sh")]);
  if (spawnSync("shellcheck", ["--version"]).status !== 0) return;
  const tests = ["compose-backup.test.sh", "compose-upgrade.test.sh"].map((name) =>
    join(root, "scripts/release", name),
  );
  const result = spawnSync("shellcheck", [...scripts, ...tests], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout);
});

test("upgrade.conf parsing rejects unsafe or inconsistent rules", () => {
  const config = readFileSync(join(root, "deploy/compose/upgrade.conf"), "utf8");
  const nextVersion = incrementSemver(versions.openrum, "patch");
  assert.match(parseUpgradeConfig(config, nextVersion).minFromVersion, /^\d+\.\d+\.\d+$/);
  const parsed = parseUpgradeConfig(
    "MIN_FROM_VERSION=0.3.0\nRENAMED_ENV=OLD_HOST:NEW_HOST\nREMOVED_ENV=OLD_FLAG\nACK=clickhouse-restart\n",
    "0.4.0",
  );
  assert.deepEqual(parsed.lists, [
    ["RENAMED_ENV", "OLD_HOST:NEW_HOST"],
    ["REMOVED_ENV", "OLD_FLAG"],
    ["ACK", "clickhouse-restart"],
  ]);
  for (const [text, message] of [
    ["MIN_FROM_VERSION=0.4.0\n", /must be older than 0\.4\.0/],
    ["MIN_FROM_VERSION=v0.3\n", /release version/],
    ["", /release version/],
    ["MIN_FROM_VERSION=0.3.0\nMIN_FROM_VERSION=0.3.1\n", /set twice/],
    ["MIN_FROM_VERSION=0.3.0\nRENAMED_ENV=OLD_HOST\n", /invalid RENAMED_ENV/],
    ["MIN_FROM_VERSION=0.3.0\nREMOVED_ENV=$(id)\n", /invalid REMOVED_ENV/],
    ["MIN_FROM_VERSION=0.3.0\nFILE=abc  init.sh\n", /unknown key FILE/],
  ]) {
    assert.throws(() => parseUpgradeConfig(text, "0.4.0"), message);
  }
});

test("packageComposeBundle creates a standalone tarball with a verified upgrade manifest", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "openrum-bundle-test-"));
  const version = incrementSemver(versions.openrum, "patch");
  const prefix = `openrum-compose-${version}`;
  try {
    const archivePath = await packageComposeBundle({ root, version, outputDir: outDir });
    const listing = execFileSync("tar", ["-tzf", archivePath], { encoding: "utf8" })
      .trim()
      .split("\n");
    for (const expected of [
      "production.compose.yml",
      "production.external-proxy.yml",
      "production.Caddyfile",
      "clickhouse/config.d/openrum-cluster.xml",
      "clickhouse/config.d/openrum-standalone.xml",
      ".env.production.example",
      "init.sh",
      "backup-production.sh",
      "restore-production.sh",
      "upgrade.sh",
      "UPGRADE",
      "README.md",
    ]) {
      assert.ok(
        listing.includes(`${prefix}/${expected}`),
        `missing ${expected} in bundle: ${listing.join(", ")}`,
      );
    }
    assert.equal(
      listing.some((entry) => entry.includes("Dockerfile") || entry.includes("services/")),
      false,
    );

    execFileSync("tar", ["-xzf", archivePath, "-C", outDir]);
    const bundleDir = join(outDir, prefix);
    for (const script of [
      "init.sh",
      "backup-production.sh",
      "restore-production.sh",
      "upgrade.sh",
    ]) {
      assert.ok(statSync(join(bundleDir, script)).mode & 0o100, `${script} is not executable`);
    }
    const manifest = readFileSync(join(bundleDir, "UPGRADE"), "utf8");
    assert.match(manifest, /^FORMAT=1$/m);
    assert.match(manifest, new RegExp(`^VERSION=${version.replaceAll(".", "\\.")}$`, "m"));
    assert.match(manifest, new RegExp(`^IMAGE=ghcr\\.io/open-rum/openrum:${version}$`, "m"));
    assert.match(manifest, /^MIN_FROM_VERSION=\d+\.\d+\.\d+$/m);
    const files = [...manifest.matchAll(/^FILE=([0-9a-f]{64}) {2}(.+)$/gm)];
    const bundled = listing
      .filter((entry) => !entry.endsWith("/"))
      .map((entry) => entry.slice(prefix.length + 1))
      .filter((entry) => entry !== "UPGRADE")
      .sort();
    assert.deepEqual(files.map((match) => match[2]).sort(), bundled);
    for (const [, digest, rel] of files) {
      const actual = createHash("sha256")
        .update(readFileSync(join(bundleDir, rel)))
        .digest("hex");
      assert.equal(actual, digest, `UPGRADE checksum for ${rel}`);
    }
    assert.match(
      readFileSync(join(bundleDir, ".env.production.example"), "utf8"),
      new RegExp(`^OPENRUM_IMAGE=ghcr\\.io/open-rum/openrum:${version}$`, "m"),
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
