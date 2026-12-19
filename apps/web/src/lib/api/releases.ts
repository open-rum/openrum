import { tr } from "@/i18n";
import { z } from "zod";
import { HTTPError, csrfHeaders } from "@/lib/auth/session";
import { requestJSON, requestJSONWithStatus, requestNoContent } from "./client";
import { mappedStackSchema } from "./issues";
import { sha256HexBytes } from "@/lib/sha256";

const isoTime = z.iso.datetime({ offset: true });

/** Server-side ceiling for one Source Map artifact (sourcemap.MaxMapBytes, 64 MiB). */
export const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;

export const releaseSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  version: z.string(),
  dist: z.string(),
  commitSha: z.string(),
  deployedAt: isoTime.nullable().optional(),
  createdAt: isoTime,
  updatedAt: isoTime,
  artifactCount: z.number().int().nonnegative().default(0),
  readyCount: z.number().int().nonnegative().default(0),
});
export const artifactSchema = z.object({
  id: z.string(),
  releaseId: z.string(),
  artifactName: z.string(),
  artifactType: z.enum(["sourcemap", "proguard", "dsym"]).optional(),
  sizeBytes: z.number().int().positive(),
  status: z.enum(["pending", "ready", "failed"]),
  errorMessage: z.string().nullable().optional(),
  createdAt: isoTime,
  updatedAt: isoTime,
});
const releasePageSchema = z.object({
  releases: z.array(releaseSchema),
  nextCursor: z.string().nullable().optional(),
});
const sourceMapStatusSchema = z.object({
  storage: z.enum(["ready", "not_configured", "unavailable"]),
  maxArtifactBytes: z.number().int().positive().default(MAX_ARTIFACT_BYTES),
  remapWindowDays: z.number().int().positive().default(7),
  // False when storage refuses deletes: deleting files leaves them in the bucket.
  deleteAllowed: z.boolean().default(true),
});
const createdArtifactSchema = z.union([
  z.object({ artifact: artifactSchema, skipped: z.literal(true) }),
  z.object({
    artifact: artifactSchema,
    skipped: z.literal(false).optional(),
    partSize: z.number().int().positive(),
    partCount: z.number().int().positive(),
  }),
]);

export type Release = z.infer<typeof releaseSchema>;
export type ReleasePage = z.infer<typeof releasePageSchema>;
export type Artifact = z.infer<typeof artifactSchema>;
export type SourceMapMatch = z.infer<typeof mappedStackSchema>;
export type SourceMapStatus = z.infer<typeof sourceMapStatusSchema>;
export type CreatedArtifact = z.infer<typeof createdArtifactSchema>;

function projectPath(projectId: string) {
  return `/api/v1/projects/${encodeURIComponent(projectId)}`;
}
function releasePath(projectId: string, releaseId: string) {
  return `${projectPath(projectId)}/releases/${encodeURIComponent(releaseId)}`;
}
function jsonHeaders() {
  return { "Content-Type": "application/json", ...csrfHeaders() };
}

export function listReleases(
  projectId: string,
  options: { q?: string; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
) {
  const parameters = new URLSearchParams({ limit: String(options.limit ?? 20) });
  if (options.q) parameters.set("q", options.q);
  if (options.cursor) parameters.set("cursor", options.cursor);
  return requestJSON(
    releasePageSchema,
    `${projectPath(projectId)}/releases?${parameters.toString()}`,
    { signal },
  );
}

/** Idempotent: an existing (version, dist) comes back with `created: false`. */
export async function createRelease(
  projectId: string,
  input: { version: string; dist: string; commitSha: string },
) {
  const { data, status } = await requestJSONWithStatus(
    releaseSchema,
    `${projectPath(projectId)}/releases`,
    {
      method: "POST",
      headers: jsonHeaders(),
      // Registering a release is not deploying it; the list shows "登记于" until a
      // deploy time is reported.
      body: JSON.stringify(input),
    },
  );
  return { release: data, created: status === 201 };
}

function deleteRequest(path: string, fallback: string) {
  return requestNoContent(path, { method: "DELETE", headers: csrfHeaders() }, fallback);
}

export function deleteRelease(projectId: string, releaseId: string) {
  return deleteRequest(releasePath(projectId, releaseId), tr("删除版本失败，请稍后重试。"));
}

export function getSourceMapStatus(projectId: string, signal?: AbortSignal) {
  return requestJSON(sourceMapStatusSchema, `${projectPath(projectId)}/sourcemaps/status`, {
    signal,
  });
}

export function listArtifacts(projectId: string, releaseId: string, signal?: AbortSignal) {
  return requestJSON(
    z.object({ artifacts: z.array(artifactSchema) }),
    `${releasePath(projectId, releaseId)}/artifacts`,
    { signal },
  );
}

/** Registers one Source Map; the answer says how many parts to send, or that it is unchanged. */
export function createArtifact(
  projectId: string,
  releaseId: string,
  input: {
    artifactName: string;
    artifactType?: "sourcemap" | "proguard" | "dsym";
    sha256: string;
    sizeBytes: number;
    replace?: boolean;
  },
) {
  return requestJSON(createdArtifactSchema, `${releasePath(projectId, releaseId)}/artifacts`, {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(input),
  });
}

export function completeArtifact(projectId: string, releaseId: string, artifactId: string) {
  return requestJSON(
    artifactSchema,
    `${releasePath(projectId, releaseId)}/artifacts/${encodeURIComponent(artifactId)}/complete`,
    { method: "POST", headers: csrfHeaders() },
  );
}

/**
 * Sends one part of a Source Map to the API, which stores it in object storage; the
 * browser never talks to the bucket, so it needs no CORS rule there. XMLHttpRequest
 * rather than fetch, because only it reports upload progress.
 */
export function uploadArtifactPart(
  projectId: string,
  releaseId: string,
  artifactId: string,
  part: number,
  bytes: Blob,
  onProgress: (fraction: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(
      "PUT",
      `${releasePath(projectId, releaseId)}/artifacts/${encodeURIComponent(artifactId)}/parts/${part}`,
    );
    request.setRequestHeader("Accept", "application/json");
    request.setRequestHeader("Content-Type", "application/octet-stream");
    for (const [name, value] of Object.entries(csrfHeaders()))
      request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        onProgress(1);
        resolve();
        return;
      }
      let detail: { code?: string; message?: string; requestId?: string } | undefined;
      try {
        detail = (JSON.parse(request.responseText) as { error?: typeof detail }).error;
      } catch {
        detail = undefined;
      }
      reject(
        new HTTPError(
          request.status,
          detail?.code ?? "REQUEST_FAILED",
          detail?.requestId ?? request.getResponseHeader("X-Request-ID") ?? "",
          detail?.message ?? tr("上传失败（HTTP {0}）", request.status),
        ),
      );
    };
    const failed = () =>
      reject(new HTTPError(0, "NETWORK_ERROR", "", tr("无法连接 OpenRUM 服务端")));
    request.onerror = failed;
    request.onabort = failed;
    request.send(bytes);
  });
}

export async function sha256Hex(file: Blob) {
  return sha256HexBytes(await file.arrayBuffer());
}

export function deleteArtifact(projectId: string, releaseId: string, artifactId: string) {
  return deleteRequest(
    `${releasePath(projectId, releaseId)}/artifacts/${encodeURIComponent(artifactId)}`,
    tr("删除 Source Map 失败，请稍后重试。"),
  );
}

export function testSourceMap(
  projectId: string,
  input: { release: string; dist: string; stack: string },
) {
  return requestJSON(mappedStackSchema, `${projectPath(projectId)}/sourcemaps/test`, {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(input),
  });
}
