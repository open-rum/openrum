import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { packageComposeBundle } from "../../../scripts/release/package-compose.mjs";

const script = fileURLToPath(new URL("../public/install.sh", import.meta.url));

// Use the actual bundle and init.sh, without touching GitHub or a Docker daemon.
test("single-host installer validates a release and preserves persistent state", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "openrum-install-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const version = "9.8.7";
  const archive = await packageComposeBundle({ version, outputDir: cwd });
  const digest = createHash("sha256").update(readFileSync(archive)).digest("hex");
  const entry = `${digest}  openrum-compose-${version}.tar.gz\n`;
  const manifest = join(cwd, "SHA256SUMS");
  const stub = (name, source) =>
    writeFileSync(join(cwd, name), "#!/bin/sh\nset -eu\n" + source, { mode: 0o755 });
  stub(
    "tar",
    `
touch "$ROOT/extracted"
PATH="\${PATH#*:}" exec tar "$@"
`,
  );
  stub(
    "curl",
    `
while [ "$1" != "-o" ]; do shift; done
case "$3" in
  https://github.com/open-rum/openrum/releases/download/v${version}/*) ;;
  *) exit 1 ;;
esac
cp "$ROOT/\${3##*/}" "$2"
[ "$FAIL" != "\${3##*/}" ]
`,
  );
  stub(
    "docker",
    `
case "$*" in
  info|"ps -aq "*|"volume ls -q --filter "*) ;;
  "compose up --help") echo "--wait-timeout" ;;
  "compose "*" config")
    echo "name: openrum-production"
    echo volumes:
    for key in postgres-data clickhouse-data clickhouse-logs redis-data kafka-data caddy-data caddy-config; do
      echo "  $key:"
      echo "    name: openrum-production_$key"
    done ;;
  "volume ls -q") if [ "$FAIL" = volume ]; then echo openrum-production_postgres-data; fi ;;
  "compose --env-file .env.production -f production.compose.yml "*"up -d --wait --wait-timeout "*)
    test -f .env.production
    echo "$*" > started
    [ "$FAIL" != startup ] ;;
  *) exit 1 ;;
esac
`,
  );
  const run = (dir, fail = "", v = version, env = {}) =>
    spawnSync("sh", [script, "--domain", "rum.example.com", "--install-dir", dir, "--version", v], {
      cwd,
      encoding: "utf8",
      env: { PATH: cwd + ":" + process.env.PATH, ROOT: cwd, FAIL: fail, ...env },
    });
  const dir = join(cwd, "new stack");
  const rejected = (result, message) => {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, message);
  };
  for (const invalid of ["0.4.1", "../latest", "1.2", "x.y.z", "1.0.0\n2.0.0"]) {
    rejected(run(dir, "", invalid), /version/);
  }
  for (const sums of [
    entry + entry,
    entry.trim() + "-other\n",
    entry.replaceAll(".", "x"),
    "0".repeat(64) + entry.slice(64),
  ]) {
    writeFileSync(manifest, sums);
    rejected(run(dir), /SHA/);
  }
  writeFileSync(manifest, entry);
  for (const file of ["SHA256SUMS", `openrum-compose-${version}.tar.gz`]) {
    rejected(run(dir, file), /Cannot download/);
  }
  rejected(run(dir, "", version, { OPENRUM_IMAGE: "custom" }), /overrides/);
  assert.ok(!existsSync(join(cwd, "extracted")));
  rejected(run(dir, "volume"), /already has containers or volumes/);
  assert.ok(existsSync(join(cwd, "extracted")));
  assert.ok(!existsSync(dir));
  const link = join(cwd, "link");
  symlinkSync(dir, link);
  rejected(run(link), /exists/);
  const failed = run(dir, "startup");
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /Do not rerun/);
  assert.doesNotMatch(failed.stdout, /services are ready/);
  const config = join(dir, ".env.production");
  const original = readFileSync(config, "utf8");
  assert.equal(statSync(config).mode & 0o777, 0o600);
  assert.ok(original.includes("OPENRUM_CLICKHOUSE_CONFIG=openrum-standalone.xml"));
  assert.ok(original.includes("OPENRUM_IMAGE=ghcr.io/open-rum/openrum:" + version));
  rejected(run(dir), /exists/);
  assert.ok(readFileSync(config, "utf8") === original);
  const other = join(cwd, "other");
  const ok = run(other, "", "v" + version);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /https:\/\/rum.example.com\/setup/);
  assert.doesNotMatch(readFileSync(join(other, "started"), "utf8"), /external-proxy/);
  const piped = (name, ...args) =>
    spawnSync("sh", ["-s", "--", "--version", version, "--install-dir", name, ...args], {
      cwd,
      input: readFileSync(script),
      encoding: "utf8",
      env: { PATH: cwd + ":" + process.env.PATH, ROOT: cwd, FAIL: "" },
    });
  for (const mode of ["local", "external"]) {
    const args =
      mode === "local" ? [] : ["--domain", "rum.example.com", "--trusted-proxies", "192.0.2.1"];
    const result = piped(mode, "--mode", mode, ...args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      readFileSync(join(cwd, mode, "started"), "utf8"),
      /-f production.external-proxy.yml/,
    );
    const settings = readFileSync(join(cwd, mode, ".env.production"), "utf8");
    assert.ok(
      settings.includes(
        mode === "local" ? "OPENRUM_DOMAIN=rum.localhost" : "INGEST_TRUSTED_PROXIES=192.0.2.1",
      ),
    );
  }
  for (const mode of ["caddy", "external"]) {
    const name = "prepare-" + mode;
    const staged = piped(name, "--mode", mode, "--domain", "rum.example.com", "--no-start");
    assert.equal(staged.status, 0, staged.stderr);
    assert.match(staged.stdout, /up -d --wait/);
    assert.equal(staged.stdout.includes("production.external-proxy.yml"), mode === "external");
    assert.ok(!existsSync(join(cwd, name, "started")));
    assert.equal(statSync(join(cwd, name, ".env.production")).mode & 0o777, 0o600);
  }
});

test("a truncated installer piped into sh never starts installation", () => {
  const source = readFileSync(script, "utf8").trimEnd();
  const result = spawnSync("sh", ["-s", "--", "--help"], {
    input: source.slice(0, -1),
    encoding: "utf8",
  });
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
});
