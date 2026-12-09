// Keeps the maintainer's release summary when release-please rewrites a release pull request,
// copies it to the top of the GitHub Release, and starts the publish workflows for new tags.
//
// release-please rebuilds a release PR's description from commits on every push to main, and
// builds the GitHub Release body only from the generated list below the first `---` line. The
// maintainer writes the English and Chinese summary above that line, so this script saves it
// before release-please runs, puts it back afterwards, and prepends it to the release.
//
//   node scripts/release/release-summary.mjs save <file>      before release-please
//   node scripts/release/release-summary.mjs restore <file>   after release-please
//   node scripts/release/release-summary.mjs publish          after release-please, with
//     RELEASE_PLEASE_OUTPUTS set to the action's outputs as JSON. It prepends summaries to the
//     new releases and, when DISPATCH_PUBLISH=true, starts the publish workflow for each tag.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const config = JSON.parse(readFileSync(join(root, "release-please-config.json"), "utf8"));
const header = config["pull-request-header"];

// Tags start the same workflows they would if pushed by hand, npm packages before the product.
const WORKFLOWS = [
  [/^browser-v/, "publish-sdk.yml"],
  [/^sourcemap-v/, "publish-tools.yml"],
  [/^cli-v/, "publish-tools.yml"],
  [/^v\d/, "release.yml"],
];

/** The maintainer's text above release-please's own header and the first `---` line. */
export function extractSummary(body) {
  const lines = (body ?? "").replace(/\r\n/g, "\n").split("\n");
  const delimiter = lines.indexOf("---");
  if (delimiter === -1) return "";
  return lines.slice(0, delimiter).join("\n").replace(header, "").trim();
}

/** Puts a summary back above release-please's header unless the body already carries it. */
export function withSummary(body, summary) {
  if (!summary || extractSummary(body) === summary) return body;
  const normalized = body.replace(/\r\n/g, "\n");
  const index = normalized.indexOf(header);
  if (index === -1) return `${summary}\n\n${normalized}`;
  return `${normalized.slice(0, index)}${summary}\n\n${normalized.slice(index)}`;
}

export function prependSummary(notes, summary) {
  if (!summary || notes.startsWith(summary)) return notes;
  return `${summary}\n\n${notes}`;
}

/** Released tags and their pull requests from release-please-action's outputs. */
export function releasedTags(outputs) {
  const paths = JSON.parse(outputs.paths_released || "[]");
  const key = (path, name) => (path === "." ? name : `${path}--${name}`);
  const releases = paths.map((path) => ({
    tag: outputs[key(path, "tag_name")],
    pr: Number(outputs[key(path, "prNumber")]) || undefined,
  }));
  const order = (tag) => WORKFLOWS.findIndex(([pattern]) => pattern.test(tag));
  return releases
    .filter(({ tag }) => order(tag) !== -1)
    .sort((a, b) => order(a.tag) - order(b.tag));
}

export function workflowFor(tag) {
  return WORKFLOWS.find(([pattern]) => pattern.test(tag))?.[1];
}

function gh(args, input) {
  return execFileSync("gh", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"] });
}

function save(file) {
  const prs = JSON.parse(
    gh([
      "pr",
      "list",
      "--state",
      "open",
      "--label",
      "autorelease: pending",
      "--json",
      "number,body",
    ]),
  );
  const summaries = Object.fromEntries(
    prs.map(({ number, body }) => [number, extractSummary(body)]).filter(([, summary]) => summary),
  );
  writeFileSync(file, JSON.stringify(summaries));
  console.log(`Saved summaries for ${Object.keys(summaries).length} release pull request(s).`);
}

function restore(file) {
  const summaries = JSON.parse(readFileSync(file, "utf8"));
  for (const [number, summary] of Object.entries(summaries)) {
    const { body, state } = JSON.parse(gh(["pr", "view", number, "--json", "body,state"]));
    if (state !== "OPEN") continue;
    const updated = withSummary(body, summary);
    if (updated === body) continue;
    gh(["pr", "edit", number, "--body-file", "-"], updated);
    console.log(`Restored the release summary on #${number}.`);
  }
}

function publish() {
  const outputs = JSON.parse(process.env.RELEASE_PLEASE_OUTPUTS || "{}");
  for (const { tag, pr } of releasedTags(outputs)) {
    if (pr) {
      const summary = extractSummary(
        JSON.parse(gh(["pr", "view", String(pr), "--json", "body"])).body,
      );
      const { body } = JSON.parse(gh(["release", "view", tag, "--json", "body"]));
      const notes = prependSummary(body, summary);
      if (notes !== body) {
        gh(["release", "edit", tag, "--notes-file", "-"], notes);
        console.log(`Added the summary from #${pr} to ${tag}.`);
      }
    }
    if (process.env.DISPATCH_PUBLISH === "true") {
      const workflow = workflowFor(tag);
      gh(["workflow", "run", workflow, "--ref", tag, "-f", `version=${tag}`, "-f", "publish=true"]);
      console.log(`Started ${workflow} for ${tag}.`);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, file] = process.argv.slice(2);
  if (command === "save") save(file);
  else if (command === "restore") restore(file);
  else if (command === "publish") publish();
  else {
    console.error("Usage: release-summary.mjs save <file> | restore <file> | publish");
    process.exit(1);
  }
}
