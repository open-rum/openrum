import { copyFile, glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Run after Astro and the standalone Playground build so they share one loader.
// Ordinary site archives, the self-hosted Console and SDKs never run this step.
export async function installAnalytics(dist) {
  const tag = '<script defer src="/site-analytics.js"></script>';
  await copyFile(new URL("./site-analytics.js", import.meta.url), join(dist, "site-analytics.js"));
  for await (const name of glob("**/*.html", { cwd: dist })) {
    const path = join(dist, name);
    const html = await readFile(path, "utf8");
    // Count only the destination of legacy documentation redirects.
    if (/<meta\b[^>]*http-equiv=["']refresh["']/i.test(html) || html.includes(tag)) continue;
    if (!html.includes("</head>")) throw new Error(`Missing head in ${name}`);
    await writeFile(path, html.replace("</head>", tag + "</head>"));
  }
}

if (import.meta.main) await installAnalytics(process.argv[2]);
