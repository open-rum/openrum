// Compare blobs, not the PR title or an allowlist of paths alone. Any config,
// permission or other version change must take the normal CI path.
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

export function productOnly(
  base,
  head,
  git = (...args) => execFileSync("git", args, { encoding: "utf8" }),
) {
  if (![base, head].every((sha) => /^[a-f0-9]{40}$/.test(sha))) return false;
  const files = [
    "versions.json",
    "README.md",
    "README.zh-CN.md",
    "deploy/compose/.env.production.example",
    "deploy/helm/openrum/Chart.yaml",
    "deploy/helm/openrum/values.yaml",
  ];
  const changed = git("diff", "--no-renames", "--name-only", "-z", base, head)
    .split("\0")
    .filter(Boolean);
  if (changed.length !== files.length || changed.some((f) => !files.includes(f))) return false;
  if (git("diff", "--summary", base, head).trim()) return false;
  const read = (ref, file) => git("show", ref + ":" + file);
  const old = JSON.parse(read(base, files[0])).openrum;
  const next = JSON.parse(read(head, files[0])).openrum;
  if (!old || !/^\d+\.\d+\.\d+(-[\w.-]+)?$/.test(next) || next === old) return false;
  return files.every((file) => {
    const before = read(base, file);
    const expected = before
      .split("\n")
      .map((line) => {
        if (file === "versions.json" && !/^\s*"openrum":/.test(line)) return line;
        if (file.endsWith(".md")) {
          if (!line.includes("<!-- versions.json:openrum -->")) return line;
          const badge = "https://ghcr-badge.egpl.dev/open-rum/openrum/size?tag=";
          return line.replace(badge + old + "&amp;", badge + next + "&amp;");
        }
        if (file.endsWith(".yaml") && !line.includes("# versions.json:openrum")) return line;
        if (file.endsWith(".example") && !line.startsWith("OPENRUM_IMAGE=")) return line;
        return line.replace(old, next);
      })
      .join("\n");
    return expected === read(head, file);
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = productOnly(...process.argv.slice(2)) ? 0 : 1;
