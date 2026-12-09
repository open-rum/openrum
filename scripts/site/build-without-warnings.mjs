import { spawn } from "node:child_process";

// Builds the public site and fails when Astro, Vite or Lightning CSS logs a warning.
// `astro check --minimumFailingSeverity hint` covers type diagnostics; this covers the
// build itself, where problems such as an unprocessed `@theme` rule only appear as log lines.

// Starlight renders src/content/docs/404.md through its own /404 route and also lists it in
// the catch-all docs route, so Astro reports the duplicate on every build. The dedicated
// route wins and the page is correct; the warning comes from Starlight, not from our content.
const allowed = [/Could not render `\/404` from route `\/\[\.\.\.slug\]`/];

const ansi = new RegExp(String.raw`\u001b\[[0-9;]*m`, "g");
const child = spawn("pnpm", ["--filter", "@openrum/site", "build"], {
  stdio: ["inherit", "pipe", "pipe"],
});
let output = "";
for (const stream of [child.stdout, child.stderr]) {
  stream.on("data", (chunk) => {
    output += chunk;
    (stream === child.stdout ? process.stdout : process.stderr).write(chunk);
  });
}

const code = await new Promise((resolve) => child.on("close", resolve));
if (code !== 0) process.exit(code ?? 1);

const warnings = output
  .replace(ansi, "")
  .split("\n")
  .filter((line) => /\[WARN\]/.test(line) && !allowed.some((pattern) => pattern.test(line)));
if (warnings.length > 0) {
  console.error(`\nPublic-site build logged ${warnings.length} warning(s):`);
  for (const line of warnings) console.error(`  ${line.trim()}`);
  console.error("Fix the cause, or explain an unavoidable upstream warning in this script.");
  process.exit(1);
}
