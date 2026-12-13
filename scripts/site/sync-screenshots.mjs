import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import manifest from "./screenshots.json" with { type: "json" };

const output = new URL("../../apps/site/public/screenshots/", import.meta.url);
const base = `https://raw.githubusercontent.com/open-rum/openrum/${manifest.revision}/site/screenshots/`;
const digest = (data) => createHash("sha256").update(data).digest("hex");
const files = Object.entries(manifest.files).values();
await mkdir(output, { recursive: true });

async function download() {
  for (const [name, hash] of files) {
    const file = new URL(name, output);
    const cached = await readFile(file).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (cached && digest(cached) === hash) continue;
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetch(base + name, { signal: AbortSignal.timeout(20000) });
        if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
        const data = new Uint8Array(await response.arrayBuffer());
        if (digest(data) !== hash) throw new Error(`Checksum mismatch for ${name}`);
        const temp = new URL(name + "." + process.pid + ".tmp", output);
        await writeFile(temp, data);
        await rename(temp, file);
        break;
      } catch (error) {
        if (attempt >= 3) throw error;
        await wait(500 * 2 ** attempt);
      }
    }
  }
}

await Promise.all(Array.from({ length: 6 }, download));
