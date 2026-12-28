import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { mergeOciArchives } from "./merge-oci-archives.mjs";
import { productOnly, releaseVersionOnly } from "./product-only.mjs";
import { candidate, latestRun } from "./reuse.mjs";
import { waitForNpmVersion } from "./wait-npm-version.mjs";

const now = Date.parse("2026-12-14T12:00:00Z");
const sha = "1".repeat(40);
const match = {
  repo: "open-rum/openrum",
  sha,
  workflow: "release.yml",
  event: "workflow_dispatch",
};
const run = {
  id: 10,
  run_attempt: 2,
  status: "completed",
  conclusion: "success",
  head_sha: sha,
  head_repository: { full_name: match.repo },
  head_branch: "main",
  path: ".github/workflows/release.yml",
  event: match.event,
  created_at: new Date(now - 1000).toISOString(),
};

test("only the latest same-repository, same-commit main run is considered", () => {
  for (const change of [
    { path: ".github/workflows/ci.yml" },
    { head_branch: "release" },
    { head_repository: { full_name: "fork/openrum" } },
    { event: "pull_request" },
    { head_sha: "2".repeat(40) },
    { created_at: "invalid" },
  ])
    assert.equal(latestRun([{ ...run, ...change }], match, now), undefined);
  assert.equal(latestRun([run], match, now + 86400000), undefined);
  assert.equal(latestRun([run], match, now), run);
  const failed = { ...run, id: 11, conclusion: "failure" };
  assert.equal(latestRun([run, failed], match, now), failed);
  const ci = { ...run, path: ".github/workflows/ci.yml", event: "push" };
  assert.equal(latestRun([ci], { ...match, workflow: "ci.yml", event: "push" }, now), ci);
});

test("a verified rehearsal bundle requires amd64 image, arm64 image, and release from one attempt", () => {
  const [amd64, arm64, release] = ["image-amd64", "image-arm64", "release"].map((part, i) => ({
    name: "openrum-" + part + "-0.4.0-2",
    id: i + 1,
    workflow_run: { id: 10, head_sha: sha },
    digest: "sha256:" + "a".repeat(64),
    expired: false,
    expires_at: new Date(now + 60000).toISOString(),
  }));
  const check = (items, r = run, v = "0.4.0") => candidate(items, r, v, now);
  assert.deepEqual(check([amd64, arm64, release]), {
    image_amd64: "1:" + "a".repeat(64),
    image_arm64: "2:" + "a".repeat(64),
    release: "3:" + "a".repeat(64),
  });
  for (const invalid of [
    { expired: true },
    { expires_at: new Date(now).toISOString() },
    { digest: "invalid" },
    { workflow_run: { id: 9, head_sha: sha } },
    { workflow_run: { id: 10, head_sha: "wrong" } },
    { id: null },
  ]) {
    assert.equal(check([{ ...amd64, ...invalid }, arm64, release]), undefined);
  }
  for (const items of [
    [amd64, release],
    [arm64, release],
    [amd64, arm64],
    [amd64, arm64, release, release],
  ])
    assert.equal(check(items), undefined);
  for (const invalid of [
    { status: "in_progress" },
    { conclusion: "failure" },
    { run_attempt: 3 },
  ]) {
    assert.equal(check([amd64, arm64, release], { ...run, ...invalid }), undefined);
  }
  assert.equal(check([amd64, arm64, release], run, "0.4.1"), undefined);
});

test("a version-only PR cannot include unrelated config, SDK changes or mode changes", () => {
  const head = "2".repeat(40);
  const badge =
    "https://ghcr-badge.egpl.dev/open-rum/openrum/size?tag=0.3.6&amp;label=Docker <!-- versions.json:openrum -->";
  const files = {
    "README.md": badge,
    "README.zh-CN.md": badge,
    "versions.json": '  "openrum": "0.3.6",\n  "browser": "0.2.3"',
    "deploy/compose/.env.production.example": "OPENRUM_IMAGE=ghcr.io/open-rum/openrum:0.3.6",
    "deploy/helm/openrum/Chart.yaml":
      "version: 0.3.6 # versions.json:openrum\nappVersion: 0.3.6 # versions.json:openrum",
    "deploy/helm/openrum/values.yaml": "  tag: 0.3.6 # versions.json:openrum",
  };
  files["versions.json"] = "{\n" + files["versions.json"] + "\n}";
  function check(change = {}, summary = "") {
    return productOnly(sha, head, (cmd, arg) => {
      if (cmd === "diff")
        return arg === "--summary"
          ? summary
          : Object.keys({ ...files, ...change }).join("\0") + "\0";
      const [ref, file] = arg.split(":");
      if (ref === sha) return files[file];
      return change[file] ?? files[file].replaceAll("0.3.6", "0.4.0");
    });
  }
  assert.equal(check(), true);
  assert.equal(check({ "README.md": badge.replace("0.3.6", "0.4.0") + " extra" }), false);
  assert.equal(check({ Dockerfile: "FROM alpine" }), false);
  assert.equal(
    check({
      "versions.json": files["versions.json"].replace("0.3.6", "0.4.0").replace("0.2.3", "0.2.4"),
    }),
    false,
  );
  assert.equal(
    check({
      "deploy/helm/openrum/values.yaml": "  tag: 0.4.0 # versions.json:openrum\nextra: true",
    }),
    false,
  );
  assert.equal(check({}, "mode change"), false);
});

test("releaseVersionOnly accepts combined target bumps and rejects extraneous edits", () => {
  const head = "2".repeat(40);
  const baseFiles = {
    "versions.json": JSON.stringify(
      { openrum: "0.6.0", browser: "0.2.3", sourcemap: "0.4.0", cli: "0.4.0" },
      null,
      2,
    ),
    "packages/browser-sdk/package.json": JSON.stringify(
      { name: "@openrum/browser", version: "0.2.3" },
      null,
      2,
    ),
    "packages/browser-sdk/src/transport/sender.ts":
      'const SDK_VERSION = "0.2.3"; // versions.json:browser\nconst other = "0.2.3";\n',
    "services/api/internal/handlers/browser_sdk.go": [
      "// versions.json:browser start",
      'BrowserSDKVersion = "0.2.3"',
      "// versions.json:end",
    ].join("\n"),
    "deploy/helm/openrum/Chart.yaml": "version: 0.6.0 # versions.json:openrum",
  };
  const nextFiles = {
    "versions.json": JSON.stringify(
      { openrum: "0.7.0", browser: "0.3.0", sourcemap: "0.4.0", cli: "0.4.0" },
      null,
      2,
    ),
    "packages/browser-sdk/package.json": JSON.stringify(
      { name: "@openrum/browser", version: "0.3.0" },
      null,
      2,
    ),
    "packages/browser-sdk/src/transport/sender.ts":
      'const SDK_VERSION = "0.3.0"; // versions.json:browser\nconst other = "0.2.3";\n',
    "services/api/internal/handlers/browser_sdk.go": [
      "// versions.json:browser start",
      'BrowserSDKVersion = "0.3.0"',
      "// versions.json:end",
    ].join("\n"),
    "deploy/helm/openrum/Chart.yaml": "version: 0.7.0 # versions.json:openrum",
  };

  const runCheck = (overrides = {}, extraChanged = []) => {
    const headMap = { ...nextFiles, ...overrides };
    const changed = [...Object.keys(headMap), ...extraChanged];
    return releaseVersionOnly(sha, head, (cmd, arg) => {
      if (cmd === "diff") return arg === "--summary" ? "" : changed.join("\0") + "\0";
      const [ref, file] = arg.split(":");
      return ref === sha ? baseFiles[file] : headMap[file];
    });
  };

  assert.deepEqual(runCheck(), ["browser", "openrum"]);
  // Reject touching an unmarked line even inside an allowed file.
  assert.equal(
    runCheck({
      "packages/browser-sdk/src/transport/sender.ts":
        'const SDK_VERSION = "0.3.0"; // versions.json:browser\nconst other = "0.3.0";\n',
    }),
    null,
  );
  // Reject changing a non-version field in package.json.
  assert.equal(
    runCheck({
      "packages/browser-sdk/package.json": JSON.stringify(
        { name: "@openrum/browser", version: "0.3.0", private: false },
        null,
        2,
      ),
    }),
    null,
  );
  // Reject adding any non-release source file.
  assert.equal(runCheck({}, ["internal/api/server.go"]), null);
});

test("mergeOciArchives combines single-arch OCI layouts with attestations and validates platforms", () => {
  const work = mkdtempSync(join(tmpdir(), "openrum-oci-test-"));
  try {
    const writeBlob = (dir, content) => {
      const bytes = Buffer.from(typeof content === "string" ? content : JSON.stringify(content));
      const hash = createHash("sha256").update(bytes).digest("hex");
      mkdirSync(join(dir, "blobs", "sha256"), { recursive: true });
      writeFileSync(join(dir, "blobs", "sha256", hash), bytes);
      return { digest: `sha256:${hash}`, size: bytes.length };
    };

    const makeLayout = (name, arch, nested = true) => {
      const dir = join(work, name);
      const img = writeBlob(dir, { schemaVersion: 2, arch, kind: "image" });
      const att = writeBlob(dir, { schemaVersion: 2, arch, kind: "attestation" });
      const descriptors = [
        {
          mediaType: "application/vnd.oci.image.manifest.v1+json",
          ...img,
          platform: { os: "linux", architecture: arch },
        },
        {
          mediaType: "application/vnd.oci.image.manifest.v1+json",
          ...att,
          platform: { os: "unknown", architecture: "unknown" },
          annotations: {
            "vnd.docker.reference.type": "attestation-manifest",
            "vnd.docker.reference.digest": img.digest,
          },
        },
      ];
      writeFileSync(join(dir, "oci-layout"), JSON.stringify({ imageLayoutVersion: "1.0.0" }));
      if (nested) {
        const inner = writeBlob(dir, {
          schemaVersion: 2,
          mediaType: "application/vnd.oci.image.index.v1+json",
          manifests: descriptors,
        });
        writeFileSync(
          join(dir, "index.json"),
          JSON.stringify({
            schemaVersion: 2,
            mediaType: "application/vnd.oci.image.index.v1+json",
            manifests: [{ mediaType: "application/vnd.oci.image.index.v1+json", ...inner }],
          }),
        );
      } else {
        writeFileSync(
          join(dir, "index.json"),
          JSON.stringify({
            schemaVersion: 2,
            mediaType: "application/vnd.oci.image.index.v1+json",
            manifests: descriptors,
          }),
        );
      }
      return dir;
    };

    const amd64Dir = makeLayout("amd64", "amd64", true);
    const arm64Dir = makeLayout("arm64", "arm64", false);
    const mergedDir = join(work, "merged");
    const summary = mergeOciArchives([amd64Dir, arm64Dir], mergedDir);

    assert.deepEqual(summary.platforms, ["linux/amd64", "linux/arm64"]);
    assert.equal(summary.manifestCount, 4);

    const outerIndex = JSON.parse(readFileSync(join(mergedDir, "index.json"), "utf8"));
    assert.equal(outerIndex.manifests.length, 1);
    assert.equal(outerIndex.manifests[0].digest, summary.digest);

    const indexHex = summary.digest.slice("sha256:".length);
    const innerIndex = JSON.parse(
      readFileSync(join(mergedDir, "blobs", "sha256", indexHex), "utf8"),
    );
    assert.equal(innerIndex.manifests.length, 4);

    // Reject duplicate architecture.
    assert.throws(
      () => mergeOciArchives([amd64Dir, makeLayout("amd64-dup", "amd64", true)], join(work, "dup")),
      /Duplicate linux platform manifest: linux\/amd64/,
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("waitForNpmVersion retries 404s and resolves as soon as exact version metadata appears", async () => {
  let calls = 0;
  const slept = [];
  const fetchImpl = async () => {
    calls += 1;
    if (calls < 3) return new Response("Not Found", { status: 404 });
    return new Response(
      JSON.stringify({
        name: "@openrum/browser",
        version: "0.3.0",
        dist: { tarball: "https://registry.npmjs.org/@openrum/browser/-/browser-0.3.0.tgz" },
      }),
      { status: 200 },
    );
  };
  const result = await waitForNpmVersion("@openrum/browser", "0.3.0", {
    fetchImpl,
    sleep: async (ms) => {
      slept.push(ms);
    },
    fastAttempts: 2,
    fastIntervalMs: 100,
    slowIntervalMs: 250,
  });
  assert.equal(result.attempts, 3);
  assert.deepEqual(slept, [100, 100]);

  await assert.rejects(
    () =>
      waitForNpmVersion("@openrum/browser", "9.9.9", {
        maxAttempts: 2,
        fetchImpl: async () => new Response("Not Found", { status: 404 }),
        sleep: async () => {},
      }),
    /did not appear on npm after 2 attempts/,
  );
});
