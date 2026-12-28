// Reuse only evidence produced by the official workflow on the exact main commit.
// A PR build, a matching tree before squash, or an older green rerun is insufficient.
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const day = 24 * 60 * 60 * 1000;
export function latestRun(runs, { repo, sha, workflow, event }, now = Date.now()) {
  const run = runs
    .filter(
      (r) =>
        r.path === ".github/workflows/" + workflow &&
        r.head_repository?.full_name === repo &&
        r.head_branch === "main" &&
        r.head_sha === sha &&
        r.event === event,
    )
    .sort((a, b) => b.id - a.id)[0];
  const age = now - Date.parse(run?.created_at);
  return age >= 0 && age < day ? run : undefined;
}

export function candidate(artifacts, run, version, now = Date.now()) {
  if (run?.status !== "completed" || run.conclusion !== "success") return;
  const result = {};
  for (const [key, part] of [
    ["image_amd64", "image-amd64"],
    ["image_arm64", "image-arm64"],
    ["release", "release"],
  ]) {
    const name = `openrum-${part}-${version}-${run.run_attempt}`;
    const matches = artifacts.filter((a) => a.name === name);
    if (matches.length !== 1) return;
    const a = matches[0];
    if (
      a.expired ||
      !(Date.parse(a.expires_at) > now) ||
      !Number.isSafeInteger(a.id) ||
      !/^sha256:[0-9a-f]{64}$/.test(a.digest) ||
      a.workflow_run?.id !== run.id ||
      a.workflow_run.head_sha !== run.head_sha
    )
      return;
    result[key] = a.id + ":" + a.digest.slice(7);
  }
  return result;
}

function api(path) {
  return JSON.parse(
    execFileSync("gh", ["api", "repos/" + process.env.GITHUB_REPOSITORY + "/actions/" + path], {
      encoding: "utf8",
      timeout: 30000,
    }),
  );
}
function lookup(workflow, event, sha = process.env.GITHUB_SHA) {
  const repo = process.env.GITHUB_REPOSITORY;
  const runs = api(
    `workflows/${workflow}/runs?branch=main&event=${event}&head_sha=${sha}&per_page=10`,
  ).workflow_runs;
  return latestRun(runs, { repo, sha, workflow, event });
}

async function reuse(mode) {
  const output = (key, value) =>
    appendFileSync(process.env.GITHUB_OUTPUT, key + "=" + value + "\n");
  if (mode === "ci") {
    if (process.env.GITHUB_EVENT_NAME !== "push" && process.env.GITHUB_REF !== "refs/heads/main")
      return;
    for (let i = 0; i < 40; i++) {
      const run = lookup("ci.yml", "push");
      if (!run) return;
      if (run.status === "completed") {
        if (run.conclusion === "success") {
          console.log("Verified main CI run", run.id);
          output("verified", run.id);
        }
        return;
      }
      await delay(15000);
    }
  } else if (mode === "parent-ci") {
    const parentSha = process.env.PARENT_SHA;
    if (!/^[a-f0-9]{40}$/.test(parentSha || "")) return;
    const run = lookup("ci.yml", "push", parentSha);
    if (run?.status === "completed" && run.conclusion === "success") {
      console.log("Verified parent main CI run", run.id, "for", parentSha);
      output("verified", run.id);
    }
  } else if (mode === "artifacts" && process.env.GITHUB_EVENT_NAME === "push") {
    const run = lookup("release.yml", "workflow_dispatch");
    if (run?.conclusion !== "success") return;
    const bundle = candidate(api(`runs/${run.id}/artifacts`).artifacts, run, process.env.VERSION);
    if (bundle) {
      console.log("Using release rehearsal", run.id);
      output("image_amd64", bundle.image_amd64);
      output("image_arm64", bundle.image_arm64);
      output("release", bundle.release);
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  // No positive evidence means the original verification or build must run.
  await reuse(process.argv[2]).catch((err) => {
    console.warn("::warning::Cannot confirm prior results. Running fresh jobs.", err.message);
  });
}
