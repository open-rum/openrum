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
  for (const part of ["image", "release"]) {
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
    result[part] = a.id + ":" + a.digest.slice(7);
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
function lookup(workflow, event) {
  const repo = process.env.GITHUB_REPOSITORY,
    sha = process.env.GITHUB_SHA;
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
  } else if (mode === "artifacts" && process.env.GITHUB_EVENT_NAME === "push") {
    const run = lookup("release.yml", "workflow_dispatch");
    if (run?.conclusion !== "success") return;
    const pair = candidate(api(`runs/${run.id}/artifacts`).artifacts, run, process.env.VERSION);
    if (pair) {
      console.log("Using release rehearsal", run.id);
      output("image", pair.image);
      output("release", pair.release);
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  // No positive evidence means the original verification or build must run.
  await reuse(process.argv[2]).catch((err) => {
    console.warn("::warning::Cannot confirm prior results. Running fresh jobs.", err.message);
  });
}
