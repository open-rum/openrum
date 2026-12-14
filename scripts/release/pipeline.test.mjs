import assert from "node:assert/strict";
import { test } from "node:test";
import { productOnly } from "./product-only.mjs";
import { candidate, latestRun } from "./reuse.mjs";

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

test("a verified pair must be unexpired, versioned and from one successful attempt", () => {
  const [image, release] = ["image", "release"].map((part, i) => ({
    name: "openrum-" + part + "-0.4.0-2",
    id: i + 1,
    workflow_run: { id: 10, head_sha: sha },
    digest: "sha256:" + "a".repeat(64),
    expired: false,
    expires_at: new Date(now + 60000).toISOString(),
  }));
  const check = (items, r = run, v = "0.4.0") => candidate(items, r, v, now);
  assert.deepEqual(check([image, release]), {
    image: "1:" + "a".repeat(64),
    release: "2:" + "a".repeat(64),
  });
  for (const invalid of [
    { expired: true },
    { expires_at: new Date(now).toISOString() },
    { digest: "invalid" },
    { workflow_run: { id: 9, head_sha: sha } },
    { workflow_run: { id: 10, head_sha: "wrong" } },
    { id: null },
  ]) {
    assert.equal(check([{ ...image, ...invalid }, release]), undefined);
  }
  for (const items of [[image], [release], [image, release, release]])
    assert.equal(check(items), undefined);
  for (const invalid of [
    { status: "in_progress" },
    { conclusion: "failure" },
    { run_attempt: 3 },
  ]) {
    assert.equal(check([image, release], { ...run, ...invalid }), undefined);
  }
  assert.equal(check([image, release], run, "0.4.1"), undefined);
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
