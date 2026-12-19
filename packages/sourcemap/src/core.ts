import { execFile as execFileCb } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);

/** Largest Source Map the server accepts (64 MiB). */
export const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;

const DEFAULT_CONCURRENCY = 4;
const DEFAULT_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 500;
/** How often a busy server (429) is retried, separately from `retries`. */
const BUSY_RETRIES = 10;

export type OpenRUMLogger = {
  info(message: string): void;
  warn(message: string): void;
};

export type OpenRUMSourceMapOptions = {
  /** OpenRUM API origin, for example `https://rum.example.com`. */
  baseUrl: string;
  projectId: string;
  /** Must equal the `release` passed to the browser SDK `init()`. */
  release: string;
  /** Must equal the `dist` passed to the browser SDK `init()`, when used. */
  dist?: string;
  commitSha?: string;
  /** Build output directory. Defaults to Vite's `build.outDir`, or `dist` for the CLI. */
  outDir?: string;
  /**
   * URL path segment placed before each file's path relative to `outDir`, for a
   * Vite `base` or CDN sub-path such as `static/app/`. A full URL is accepted and
   * reduced to its path.
   */
  urlPrefix?: string;
  /** Project Source Map upload token (`orut_...`). Defaults to `OPENRUM_UPLOAD_TOKEN`. */
  token?: string;
  /** Overwrite a ready Artifact with the same name but different contents. */
  replace?: boolean;
  /** @deprecated Use `token`. Console session cookie value. */
  sessionCookie?: string;
  /** @deprecated Use `token`. Console CSRF token matching `sessionCookie`. */
  csrfToken?: string;
  /** Parallel uploads. Defaults to 4. */
  concurrency?: number;
  /** Retries for network errors, 5xx and 429 responses. Defaults to 2. */
  retries?: number;
  /** Base delay for exponential retry backoff. Defaults to 500 ms. */
  retryDelayMs?: number;
  /** Receives the upload summary. Defaults to Vite's logger or the console. */
  logger?: OpenRUMLogger;
};

export type SourceMapFileResult = {
  artifactName: string;
  status: "uploaded" | "skipped" | "failed";
  error?: string;
};

export type SourceMapUploadResult = {
  releaseId: string | undefined;
  uploaded: number;
  skipped: number;
  failed: number;
  files: SourceMapFileResult[];
};

export class OpenRUMApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly requestId: string | undefined;
  /** Delay the server asked for with `Retry-After`, in milliseconds. */
  readonly retryAfterMs: number | undefined;

  constructor(
    message: string,
    status: number,
    code?: string,
    requestId?: string,
    retryAfterMs?: number,
  ) {
    super(message);
    this.name = "OpenRUMApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfterMs = retryAfterMs;
  }
}

export class OpenRUMUploadError extends Error {
  readonly result: SourceMapUploadResult;

  constructor(message: string, result: SourceMapUploadResult) {
    super(message);
    this.name = "OpenRUMUploadError";
    this.result = result;
  }
}

type Release = { id: string };
type Artifact = { id: string };
type CreatedArtifact = {
  artifact: Artifact;
  skipped?: boolean;
  partSize?: number;
  partCount?: number;
};
type LocalMap = {
  artifactName: string;
  artifactType?: "sourcemap" | "proguard" | "dsym";
  contents?: NonSharedBuffer;
  sizeBytes: number;
};

export type OpenRUMProGuardOptions = Omit<OpenRUMSourceMapOptions, "outDir" | "urlPrefix"> & {
  /** Path to the ProGuard / R8 mapping.txt file. */
  file: string;
  /** Optional artifact name stored on the Release. Defaults to `mapping.txt`. */
  artifactName?: string;
};

export type OpenRUMDSYMOptions = Omit<OpenRUMSourceMapOptions, "outDir" | "urlPrefix"> & {
  /** Path to an Apple `.dSYM` bundle directory or a pre-extracted `.openrum-dsym.json` file. */
  file: string;
  /** Optional artifact name stored on the Release. Defaults to `<image>.openrum-dsym.json`. */
  artifactName?: string;
};

export async function uploadSourceMaps(
  options: OpenRUMSourceMapOptions,
): Promise<SourceMapUploadResult> {
  const auth = validateOptions(options);
  const logger = options.logger ?? console;
  if (auth.kind === "session")
    logger.warn(
      "OpenRUM: sessionCookie/csrfToken authentication is deprecated. Create a Source Map upload token under Settings → Project → Source Map and pass it as `token` or OPENRUM_UPLOAD_TOKEN.",
    );

  const output = resolve(options.outDir ?? "dist");
  const paths = await findFiles(output, (name) => name.endsWith(".map"));
  if (!paths.length) {
    logger.info(`OpenRUM: no Source Maps found in ${output}; nothing to upload.`);
    return { releaseId: undefined, uploaded: 0, skipped: 0, failed: 0, files: [] };
  }
  const prefix = normalizeUrlPrefix(options.urlPrefix);
  const maps: LocalMap[] = await Promise.all(
    paths.map(async (path) => {
      const artifactName = prefix + relative(output, path).split(sep).join("/");
      const { size } = await stat(path);
      // Oversized maps are rejected locally, so do not hold them in memory.
      if (size > MAX_ARTIFACT_BYTES) return { artifactName, sizeBytes: size };
      return { artifactName, sizeBytes: size, contents: await readFile(path) };
    }),
  );

  // Remove maps and their references before any network request, so an upload
  // failure can never leave a public build directory pointing at source code.
  await Promise.all(paths.map((path) => rm(path, { force: true })));
  await stripSourceMappingComments(output);

  const client = new ApiClient(options, auth);
  // Creating a Release is idempotent: an existing (version, dist) returns 200.
  const release = await client
    .json<Release>(`/api/v1/projects/${encodeURIComponent(options.projectId)}/releases`, {
      method: "POST",
      body: JSON.stringify({
        version: options.release,
        dist: options.dist ?? "",
        commitSha: options.commitSha ?? "",
        deployedAt: new Date().toISOString(),
      }),
    })
    .catch((error: unknown) => {
      throw new Error(
        `OpenRUM could not create release ${options.release} for project ${options.projectId} at ${options.baseUrl}: ${describeFailure(error, options)}`,
        { cause: error },
      );
    });

  const files: SourceMapFileResult[] = new Array(maps.length);
  let abortReason: string | undefined;
  let next = 0;
  const worker = async () => {
    while (next < maps.length) {
      const index = next++;
      const map = maps[index]!;
      if (abortReason) {
        files[index] = { artifactName: map.artifactName, status: "failed", error: abortReason };
        continue;
      }
      try {
        const skipped = await uploadOne(client, options, release.id, map);
        files[index] = { artifactName: map.artifactName, status: skipped ? "skipped" : "uploaded" };
      } catch (error) {
        const message = describeFailure(error, options);
        files[index] = { artifactName: map.artifactName, status: "failed", error: message };
        if (isFatal(error)) abortReason = `not attempted: ${message}`;
      }
    }
  };
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? DEFAULT_CONCURRENCY));
  await Promise.all(Array.from({ length: Math.min(concurrency, maps.length) }, worker));

  const result: SourceMapUploadResult = {
    releaseId: release.id,
    uploaded: files.filter((file) => file.status === "uploaded").length,
    skipped: files.filter((file) => file.status === "skipped").length,
    failed: files.filter((file) => file.status === "failed").length,
    files,
  };
  const label = options.dist ? `${options.release} (dist ${options.dist})` : options.release;
  const summary = `OpenRUM Source Maps for release ${label}: ${result.uploaded} uploaded, ${result.skipped} skipped (unchanged), ${result.failed} failed.`;
  if (result.failed) {
    logger.warn(summary);
    for (const file of files)
      if (file.status === "failed") logger.warn(`  ✗ ${file.artifactName}: ${file.error}`);
    throw new OpenRUMUploadError(
      `OpenRUM Source Map upload failed for ${result.failed} of ${files.length} file(s).`,
      result,
    );
  }
  logger.info(summary);
  return result;
}

/** Uploads one ProGuard / R8 mapping.txt artifact to an OpenRUM Release. */
export async function uploadProGuardMapping(
  options: OpenRUMProGuardOptions,
): Promise<SourceMapUploadResult> {
  const auth = validateOptions(options);
  const logger = options.logger ?? console;
  const filePath = resolve(options.file?.trim() || "");
  if (!options.file?.trim()) {
    throw new Error("OpenRUM: ProGuard mapping upload requires `file` (path to mapping.txt).");
  }
  const artifactName = options.artifactName?.trim() || "mapping.txt";
  const { size } = await stat(filePath);
  const map: LocalMap =
    size > MAX_ARTIFACT_BYTES
      ? { artifactName, artifactType: "proguard", sizeBytes: size }
      : {
          artifactName,
          artifactType: "proguard",
          sizeBytes: size,
          contents: await readFile(filePath),
        };

  const client = new ApiClient(options, auth);
  const release = await client
    .json<Release>(`/api/v1/projects/${encodeURIComponent(options.projectId)}/releases`, {
      method: "POST",
      body: JSON.stringify({
        version: options.release,
        dist: options.dist ?? "",
        commitSha: options.commitSha ?? "",
        deployedAt: new Date().toISOString(),
      }),
    })
    .catch((error: unknown) => {
      throw new Error(
        `OpenRUM could not create release ${options.release} for project ${options.projectId} at ${options.baseUrl}: ${describeFailure(error, options)}`,
        { cause: error },
      );
    });

  let fileResult: SourceMapFileResult;
  try {
    const skipped = await uploadOne(client, options, release.id, map);
    fileResult = { artifactName, status: skipped ? "skipped" : "uploaded" };
  } catch (error) {
    fileResult = { artifactName, status: "failed", error: describeFailure(error, options) };
  }

  const result: SourceMapUploadResult = {
    releaseId: release.id,
    uploaded: fileResult.status === "uploaded" ? 1 : 0,
    skipped: fileResult.status === "skipped" ? 1 : 0,
    failed: fileResult.status === "failed" ? 1 : 0,
    files: [fileResult],
  };
  const label = options.dist ? `${options.release} (dist ${options.dist})` : options.release;
  const summary = `OpenRUM ProGuard mapping for release ${label}: ${result.uploaded} uploaded, ${result.skipped} skipped (unchanged), ${result.failed} failed.`;
  if (result.failed) {
    logger.warn(summary);
    logger.warn(`  ✗ ${fileResult.artifactName}: ${fileResult.error}`);
    throw new OpenRUMUploadError(
      `OpenRUM ProGuard mapping upload failed: ${fileResult.error}`,
      result,
    );
  }
  logger.info(summary);
  return result;
}

type DSYMSymbolEntry = {
  offset: number;
  symbol: string;
};

type DSYMSymbolTable = {
  format: "openrum-dsym-v1";
  image: string;
  uuid?: string;
  arch?: string;
  symbols: DSYMSymbolEntry[];
};

/**
 * Uploads Apple dSYM symbols for an iOS Release.
 *
 * Accepts either:
 * - A `.dSYM` bundle directory (macOS: extracts UUID via `dwarfdump --uuid` and sorted defined
 *   text symbols via `nm -n --defined-only` into a compact `openrum-dsym-v1` JSON table), or
 * - A pre-extracted `.openrum-dsym.json` file (cross-platform).
 */
export async function uploadDSYMSymbols(
  options: OpenRUMDSYMOptions,
): Promise<SourceMapUploadResult> {
  const auth = validateOptions(options);
  const logger = options.logger ?? console;
  if (!options.file?.trim()) {
    throw new Error(
      "OpenRUM: dSYM upload requires `file` (path to a .dSYM bundle or .openrum-dsym.json).",
    );
  }
  const filePath = resolve(options.file.trim());
  const info = await stat(filePath);
  let payload: NonSharedBuffer;
  let defaultArtifactName: string;

  if (info.isDirectory()) {
    const table = await extractDSYMBundle(filePath);
    payload = Buffer.from(JSON.stringify(table), "utf8");
    defaultArtifactName = `${table.image}.openrum-dsym.json`;
  } else {
    payload = await readFile(filePath);
    let parsed: Partial<DSYMSymbolTable>;
    try {
      parsed = JSON.parse(payload.toString("utf8")) as Partial<DSYMSymbolTable>;
    } catch {
      throw new Error(
        `OpenRUM: ${filePath} is not a .dSYM directory or valid openrum-dsym-v1 JSON file.`,
      );
    }
    if (parsed.format !== "openrum-dsym-v1" || !Array.isArray(parsed.symbols)) {
      throw new Error(
        `OpenRUM: ${filePath} must use format "openrum-dsym-v1" with a "symbols" array.`,
      );
    }
    defaultArtifactName =
      parsed.image && parsed.image.trim()
        ? `${parsed.image.trim()}.openrum-dsym.json`
        : basename(filePath);
  }

  const artifactName = options.artifactName?.trim() || defaultArtifactName;
  const map: LocalMap =
    payload.byteLength > MAX_ARTIFACT_BYTES
      ? { artifactName, artifactType: "dsym", sizeBytes: payload.byteLength }
      : {
          artifactName,
          artifactType: "dsym",
          sizeBytes: payload.byteLength,
          contents: payload,
        };

  const client = new ApiClient(options, auth);
  const release = await client
    .json<Release>(`/api/v1/projects/${encodeURIComponent(options.projectId)}/releases`, {
      method: "POST",
      body: JSON.stringify({
        version: options.release,
        dist: options.dist ?? "",
        commitSha: options.commitSha ?? "",
        deployedAt: new Date().toISOString(),
      }),
    })
    .catch((error: unknown) => {
      throw new Error(
        `OpenRUM could not create release ${options.release} for project ${options.projectId} at ${options.baseUrl}: ${describeFailure(error, options)}`,
        { cause: error },
      );
    });

  let fileResult: SourceMapFileResult;
  try {
    const skipped = await uploadOne(client, options, release.id, map);
    fileResult = { artifactName, status: skipped ? "skipped" : "uploaded" };
  } catch (error) {
    fileResult = { artifactName, status: "failed", error: describeFailure(error, options) };
  }

  const result: SourceMapUploadResult = {
    releaseId: release.id,
    uploaded: fileResult.status === "uploaded" ? 1 : 0,
    skipped: fileResult.status === "skipped" ? 1 : 0,
    failed: fileResult.status === "failed" ? 1 : 0,
    files: [fileResult],
  };
  const label = options.dist ? `${options.release} (dist ${options.dist})` : options.release;
  const summary = `OpenRUM dSYM symbols for release ${label}: ${result.uploaded} uploaded, ${result.skipped} skipped (unchanged), ${result.failed} failed.`;
  if (result.failed) {
    logger.warn(summary);
    logger.warn(`  ✗ ${fileResult.artifactName}: ${fileResult.error}`);
    throw new OpenRUMUploadError(`OpenRUM dSYM symbol upload failed: ${fileResult.error}`, result);
  }
  logger.info(summary);
  return result;
}

async function extractDSYMBundle(bundlePath: string): Promise<DSYMSymbolTable> {
  const dwarfDir = resolve(bundlePath, "Contents", "Resources", "DWARF");
  let entries;
  try {
    entries = await readdir(dwarfDir, { withFileTypes: true });
  } catch {
    throw new Error(
      `OpenRUM: ${bundlePath} does not look like a .dSYM bundle (missing Contents/Resources/DWARF).`,
    );
  }
  const binaryEntry = entries.find((e) => e.isFile());
  if (!binaryEntry) {
    throw new Error(`OpenRUM: no DWARF binary found in ${dwarfDir}.`);
  }
  const binaryPath = resolve(dwarfDir, binaryEntry.name);
  const image = binaryEntry.name;

  let uuid: string | undefined;
  let arch: string | undefined;
  try {
    const { stdout } = await execFile("dwarfdump", ["--uuid", binaryPath], {
      maxBuffer: 1024 * 1024,
    });
    const match = stdout.match(/UUID:\s+([0-9A-Fa-f-]+)\s+\(([^)]+)\)/);
    if (match) {
      uuid = match[1];
      arch = match[2];
    }
  } catch {
    // dwarfdump is optional; continue with symbol extraction
  }

  let nmStdout: string;
  try {
    const res = await execFile("nm", ["-n", "--defined-only", binaryPath], {
      maxBuffer: 64 * 1024 * 1024,
    });
    nmStdout = res.stdout;
  } catch (error) {
    throw new Error(
      `OpenRUM: failed to run 'nm' on ${binaryPath}. Run on macOS with Xcode Command Line Tools installed, or pass a pre-extracted .openrum-dsym.json file. (${error instanceof Error ? error.message : String(error)})`,
    );
  }

  const symbols: DSYMSymbolEntry[] = [];
  let textBase: bigint | undefined;
  for (const line of nmStdout.split(/\r?\n/)) {
    const match = line.match(/^([0-9a-fA-F]+)\s+([tTsS])\s+(.+)$/);
    if (!match) continue;
    const addr = BigInt("0x" + match[1]!);
    const kind = match[2]!;
    if (kind !== "t" && kind !== "T") continue;
    const rawName = match[3]!.trim();
    if (!rawName) continue;
    if (textBase === undefined) {
      // Standard arm64 Mach-O __TEXT vmaddr is 0x100000000; subtract it so offsets are image-relative.
      textBase = addr >= 0x100000000n ? 0x100000000n : 0n;
    }
    const offset = Number(addr - textBase);
    if (!Number.isSafeInteger(offset) || offset < 0) continue;
    const symbol = rawName.startsWith("_") ? rawName.slice(1) : rawName;
    if (symbols.length > 0 && symbols[symbols.length - 1]!.offset === offset) continue;
    symbols.push({ offset, symbol });
  }

  return {
    format: "openrum-dsym-v1",
    image,
    ...(uuid ? { uuid } : {}),
    ...(arch ? { arch } : {}),
    symbols,
  };
}

async function uploadOne(
  client: ApiClient,
  options: OpenRUMSourceMapOptions,
  releaseId: string,
  map: LocalMap,
): Promise<boolean> {
  if (!map.contents)
    throw new Error(
      `${formatBytes(map.sizeBytes)} exceeds the 64 MiB Source Map limit; split the bundle into smaller chunks`,
    );
  const releasePath = `/api/v1/projects/${encodeURIComponent(options.projectId)}/releases/${encodeURIComponent(releaseId)}`;
  const body = map.contents;
  const created = await client
    .json<CreatedArtifact>(`${releasePath}/artifacts`, {
      method: "POST",
      body: JSON.stringify({
        artifactName: map.artifactName,
        ...(map.artifactType ? { artifactType: map.artifactType } : {}),
        sha256: createHash("sha256").update(body).digest("hex"),
        sizeBytes: body.byteLength,
        ...(options.replace ? { replace: true } : {}),
      }),
    })
    .catch((error: unknown) => {
      throw serverTooOld(error) ?? error;
    });
  if (created.skipped) return true;
  // The server sends every map through its API in parts, so the build machine only
  // needs to reach baseUrl, never the object storage behind it.
  const partSize = created.partSize ?? body.byteLength;
  const partCount = created.partCount ?? 1;
  const artifactPath = `${releasePath}/artifacts/${encodeURIComponent(created.artifact.id)}`;
  for (let part = 1; part <= partCount; part += 1) {
    await client.json(`${artifactPath}/parts/${part}`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: body.subarray((part - 1) * partSize, part * partSize),
    });
  }
  await client.json(`${artifactPath}/complete`, { method: "POST" });
  return false;
}

/**
 * An OpenRUM server older than this package has no upload endpoint: Go's router answers
 * 405 because the path exists for GET, or a bare 404 without an OpenRUM error code.
 */
function serverTooOld(error: unknown): OpenRUMApiError | undefined {
  if (!(error instanceof OpenRUMApiError)) return undefined;
  if (error.status !== 405 && !(error.status === 404 && !error.code)) return undefined;
  return new OpenRUMApiError(
    "this OpenRUM server does not accept Source Map uploads through its API",
    error.status,
    "SERVER_TOO_OLD",
    error.requestId,
  );
}

export type Auth =
  { kind: "token"; token: string } | { kind: "session"; cookie: string; csrf: string };

class ApiClient {
  readonly #options: OpenRUMSourceMapOptions;
  readonly #auth: Auth;
  readonly #base: string;

  constructor(options: OpenRUMSourceMapOptions, auth: Auth) {
    this.#options = options;
    this.#auth = auth;
    this.#base = options.baseUrl.replace(/\/+$/, "");
  }

  async json<T = unknown>(path: string, init: RequestInit): Promise<T> {
    return this.retry(async () => {
      const response = await fetch(`${this.#base}${path}`, {
        ...init,
        headers: { ...this.#headers(), ...init.headers },
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: { code?: string; message?: string; requestId?: string };
      };
      if (!response.ok)
        throw new OpenRUMApiError(
          payload.error?.message ?? `OpenRUM API request failed (${response.status})`,
          response.status,
          payload.error?.code,
          payload.error?.requestId,
          retryAfterMs(response.headers.get("Retry-After")),
        );
      return payload as T;
    });
  }

  async retry<T>(operation: () => Promise<T>): Promise<T> {
    const retries = Math.max(0, Math.floor(this.#options.retries ?? DEFAULT_RETRIES));
    const delay = this.#options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    let busy = 0;
    for (let attempt = 0; ;) {
      try {
        return await operation();
      } catch (error) {
        // A server busy with other uploads says when to come back; waiting for it does
        // not use up the retries meant for failures.
        if (error instanceof OpenRUMApiError && error.status === 429 && busy < BUSY_RETRIES) {
          busy += 1;
          await sleep(error.retryAfterMs ?? delay * 2 ** Math.min(busy, 4));
          continue;
        }
        if (attempt >= retries || !isTransient(error)) throw error;
        await sleep(delay * 2 ** attempt);
        attempt += 1;
      }
    }
  }

  #headers(): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    if (this.#auth.kind === "token") headers.Authorization = `Bearer ${this.#auth.token}`;
    else {
      headers.Cookie = `openrum_session=${this.#auth.cookie}; openrum_csrf=${this.#auth.csrf}`;
      headers["X-CSRF-Token"] = this.#auth.csrf;
    }
    return headers;
  }
}

function sleep(milliseconds: number) {
  return new Promise((done) => setTimeout(done, milliseconds));
}

function retryAfterMs(header: string | null): number | undefined {
  const seconds = Number(header);
  return header && Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

function isTransient(error: unknown): boolean {
  if (error instanceof OpenRUMApiError) {
    if (error.code === "OBJECT_STORAGE_NOT_CONFIGURED") return false;
    return error.status >= 500 || error.status === 429;
  }
  // fetch rejects with a TypeError for DNS, connection and TLS failures.
  return error instanceof TypeError;
}

function isFatal(error: unknown): boolean {
  if (!(error instanceof OpenRUMApiError)) return false;
  return (
    error.status === 401 ||
    error.status === 403 ||
    error.status === 404 ||
    error.code === "SERVER_TOO_OLD" ||
    error.code === "OBJECT_STORAGE_NOT_CONFIGURED"
  );
}

function describeFailure(error: unknown, options: OpenRUMSourceMapOptions): string {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof TypeError) {
    // fetch reports only "fetch failed"; the cause names DNS, refused or TLS failures.
    const cause = (error as { cause?: { code?: string; message?: string } }).cause;
    const reason = cause?.code ?? cause?.message;
    return `could not reach ${options.baseUrl}${reason ? ` (${reason})` : ""}; check OPENRUM_BASE_URL and that this machine can open it`;
  }
  if (!(error instanceof OpenRUMApiError)) return message;
  const suffix = error.requestId ? ` (request ${error.requestId})` : "";
  switch (error.code) {
    case "ARTIFACT_EXISTS":
      return `a different Source Map with this name is already uploaded for release ${options.release}. Use a new release for a changed build, or set replace: true (--replace) to overwrite it${suffix}`;
    case "ARTIFACT_TOO_LARGE":
      return `${message}; split the bundle into smaller chunks${suffix}`;
    case "ARTIFACT_MISMATCH":
      return `${message}; the stored object did not match the declared size or SHA-256, run the upload again${suffix}`;
    case "ARTIFACT_INCOMPLETE":
    case "PART_SIZE_MISMATCH":
      return `${message}; run the upload again${suffix}`;
    case "UPLOAD_BUSY":
      return `${message}; the server stayed busy with other uploads, run the upload again later${suffix}`;
    case "SERVER_TOO_OLD":
      return `${message}; upgrade the OpenRUM server at ${options.baseUrl}, or keep @openrum/sourcemap and @openrum/cli at 0.1.4 until it is upgraded${suffix}`;
    case "OBJECT_STORAGE_NOT_CONFIGURED":
      return `${message}; ask an Instance administrator to configure object storage${suffix}`;
    case "OBJECT_STORAGE_UNAVAILABLE":
      return `${message}; object storage is configured but failing, retry later or ask an Instance administrator${suffix}`;
    case "INVALID_UPLOAD_TOKEN":
      return `${message}; the upload token is invalid or revoked, create a new one under Settings → Project → Source Map${suffix}`;
    default:
      return `${message}${suffix}`;
  }
}

/** Normalizes a URL prefix to `a/b/` form: forward slashes, no leading slash, one trailing slash. */
export function normalizeUrlPrefix(value: string | undefined): string {
  if (!value) return "";
  const path = value
    .trim()
    .replace(/\\/g, "/")
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "")
    .replace(/[?#].*$/, "")
    .split("/")
    .filter((segment) => segment && segment !== ".")
    .join("/");
  return path ? `${path}/` : "";
}

async function findFiles(directory: string, match: (name: string) => boolean): Promise<string[]> {
  const output: string[] = [];
  async function visit(current: string) {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      const path = resolve(current, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile() && match(entry.name)) output.push(path);
    }
  }
  await visit(directory);
  return output.sort();
}

const lineComment = /^[ \t]*\/\/[#@][ \t]*sourceMappingURL=[^\r\n]*(?:\r?\n|$)/gm;
const blockComment = /\/\*[#@][ \t]*sourceMappingURL=[\s\S]*?\*\/[ \t]*(?:\r?\n)?/g;

/** Removes `sourceMappingURL` comments so deployed files no longer reference removed maps. */
export function removeSourceMappingComments(source: string): string {
  return source.replace(lineComment, "").replace(blockComment, "");
}

async function stripSourceMappingComments(directory: string) {
  const files = await findFiles(directory, (name) => /\.(?:m?js|cjs|css)$/.test(name));
  await Promise.all(
    files.map(async (path) => {
      const source = await readFile(path, "utf8");
      if (!source.includes("sourceMappingURL=")) return;
      const stripped = removeSourceMappingComments(source);
      if (stripped !== source) await writeFile(path, stripped);
    }),
  );
}

function formatBytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

/** Throws before any network call when the options cannot work; shared by the CLI and plugins. */
export function validateOptions(options: OpenRUMSourceMapOptions): Auth {
  const missing: string[] = [];
  if (!/^https?:\/\//.test(options.baseUrl ?? ""))
    missing.push("baseUrl (OPENRUM_BASE_URL, http or https URL)");
  if (!options.projectId) missing.push("projectId (OPENRUM_PROJECT_ID)");
  if (!options.release) missing.push("release (OPENRUM_RELEASE)");
  if (missing.length) throw new Error(`OpenRUM Source Map options require ${missing.join(", ")}`);

  const token = options.token ?? process.env.OPENRUM_UPLOAD_TOKEN;
  if (token) return { kind: "token", token };
  if (options.sessionCookie && options.csrfToken)
    return { kind: "session", cookie: options.sessionCookie, csrf: options.csrfToken };
  throw new Error(
    "OpenRUM Source Map upload requires an upload token: pass `token` or set OPENRUM_UPLOAD_TOKEN. Create one in Settings → Project → Source Map → Source Map upload tokens.",
  );
}
