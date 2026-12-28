// Merges single-architecture OCI archives (with optional BuildKit provenance/SBOM
// attestations) into one multi-arch OCI Image Layout directory without rebuilding
// or altering any layer, config, manifest, or attestation digest.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const INDEX_MEDIA_TYPES = new Set([
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
]);

function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function digestPath(layoutDir, digest) {
  const match = /^sha256:([0-9a-f]{64})$/.exec(digest || "");
  if (!match) throw new Error(`Unsupported or invalid digest: ${digest}`);
  return join(layoutDir, "blobs", "sha256", match[1]);
}

function readDescriptors(layoutDir) {
  const index = JSON.parse(readFileSync(join(layoutDir, "index.json"), "utf8"));
  if (!Array.isArray(index.manifests) || index.manifests.length === 0) {
    throw new Error(`OCI layout ${layoutDir} has no manifests in index.json`);
  }
  if (index.manifests.length === 1 && INDEX_MEDIA_TYPES.has(index.manifests[0].mediaType)) {
    const nestedPath = digestPath(layoutDir, index.manifests[0].digest);
    const nested = JSON.parse(readFileSync(nestedPath, "utf8"));
    if (!Array.isArray(nested.manifests) || nested.manifests.length === 0) {
      throw new Error(`Nested OCI index in ${layoutDir} has no manifests`);
    }
    return nested.manifests;
  }
  return index.manifests;
}

function isAttestationDescriptor(desc) {
  return (
    desc.annotations?.["vnd.docker.reference.type"] === "attestation-manifest" ||
    (desc.platform?.os === "unknown" && desc.platform?.architecture === "unknown")
  );
}

/**
 * Merges one or more OCI archives (.tar) or OCI layout directories into `outputDir`.
 *
 * @param {string[]} inputs
 * @param {string} outputDir
 * @param {{ requiredArches?: string[] }} [options]
 */
export function mergeOciArchives(inputs, outputDir, { requiredArches = ["amd64", "arm64"] } = {}) {
  if (!Array.isArray(inputs) || inputs.length < 2) {
    throw new Error("Expected at least two OCI archives to merge");
  }

  const tempRoot = mkdtempSync(join(tmpdir(), "openrum-oci-merge-"));
  try {
    const outBlobs = join(outputDir, "blobs", "sha256");
    mkdirSync(outBlobs, { recursive: true });

    const seenDigests = new Set();
    const seenPlatforms = new Set();
    const mergedManifests = [];

    inputs.forEach((inputPath, index) => {
      let layoutDir = inputPath;
      if (statSync(inputPath).isFile()) {
        layoutDir = join(tempRoot, `input-${index}`);
        mkdirSync(layoutDir, { recursive: true });
        execFileSync("tar", ["-xf", inputPath, "-C", layoutDir], { stdio: "pipe" });
      }

      const descriptors = readDescriptors(layoutDir);
      const srcBlobs = join(layoutDir, "blobs", "sha256");
      for (const blobName of readdirSync(srcBlobs)) {
        const src = join(srcBlobs, blobName);
        if (!statSync(src).isFile()) continue;
        const dst = join(outBlobs, blobName);
        if (existsSync(dst)) {
          if (sha256File(dst) !== sha256File(src)) {
            throw new Error(`Conflicting blob contents for sha256:${blobName}`);
          }
          continue;
        }
        copyFileSync(src, dst);
      }

      for (const desc of descriptors) {
        const blobFile = digestPath(outputDir, desc.digest);
        if (!existsSync(blobFile)) {
          throw new Error(`Missing blob ${desc.digest} referenced by ${inputPath}`);
        }
        const actualSha = `sha256:${sha256File(blobFile)}`;
        if (actualSha !== desc.digest) {
          throw new Error(`Blob digest mismatch for ${desc.digest}: got ${actualSha}`);
        }
        if (typeof desc.size === "number" && statSync(blobFile).size !== desc.size) {
          throw new Error(
            `Blob size mismatch for ${desc.digest}: expected ${desc.size}, got ${statSync(blobFile).size}`,
          );
        }

        if (!isAttestationDescriptor(desc) && desc.platform?.os === "linux") {
          const platformKey = `${desc.platform.os}/${desc.platform.architecture}`;
          if (seenPlatforms.has(platformKey)) {
            throw new Error(`Duplicate linux platform manifest: ${platformKey}`);
          }
          seenPlatforms.add(platformKey);
        }

        if (!seenDigests.has(desc.digest)) {
          seenDigests.add(desc.digest);
          mergedManifests.push(desc);
        }
      }
    });

    for (const arch of requiredArches) {
      if (!seenPlatforms.has(`linux/${arch}`)) {
        throw new Error(`Merged OCI index is missing required platform linux/${arch}`);
      }
    }

    const indexBytes = Buffer.from(
      JSON.stringify({
        schemaVersion: 2,
        mediaType: "application/vnd.oci.image.index.v1+json",
        manifests: mergedManifests,
      }),
      "utf8",
    );
    const indexSha = createHash("sha256").update(indexBytes).digest("hex");
    writeFileSync(join(outBlobs, indexSha), indexBytes);
    writeFileSync(join(outputDir, "oci-layout"), JSON.stringify({ imageLayoutVersion: "1.0.0" }));
    writeFileSync(
      join(outputDir, "index.json"),
      JSON.stringify({
        schemaVersion: 2,
        mediaType: "application/vnd.oci.image.index.v1+json",
        manifests: [
          {
            mediaType: "application/vnd.oci.image.index.v1+json",
            digest: `sha256:${indexSha}`,
            size: indexBytes.length,
          },
        ],
      }),
    );

    return {
      digest: `sha256:${indexSha}`,
      platforms: [...seenPlatforms].sort(),
      manifestCount: mergedManifests.length,
    };
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length < 3) {
    console.error(
      "Usage: node scripts/release/merge-oci-archives.mjs <archive1> <archive2> [...] <output-dir>",
    );
    process.exit(1);
  }
  const outputDir = args.pop();
  const summary = mergeOciArchives(args, outputDir);
  console.log(JSON.stringify(summary));
}
