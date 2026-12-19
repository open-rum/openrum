import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  normalizeUrlPrefix,
  OpenRUMUploadError,
  removeSourceMappingComments,
  uploadDSYMSymbols,
  uploadSourceMaps,
  type OpenRUMSourceMapOptions,
} from "../src/index.ts";
import { validateOptions } from "../src/core.ts";
import { openRUMSourceMaps } from "../src/vite.ts";

type Call = { method: string; url: string; headers: Headers; body: string; bytes: Uint8Array };
type Handler = (call: Call) => Response | Promise<Response>;

function mockFetch(context: TestContext, handler: Handler): Call[] {
  const calls: Call[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const call: Call = {
      method: init?.method ?? "GET",
      url: String(input),
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : "",
      bytes: init?.body instanceof Uint8Array ? init.body : new Uint8Array(),
    };
    calls.push(call);
    return handler(call);
  };
  context.after(() => {
    globalThis.fetch = originalFetch;
  });
  return calls;
}

function created(id = "artifact-id", partSize = 8 * 1024 * 1024, partCount = 1) {
  return Response.json({ artifact: { id }, skipped: false, partSize, partCount }, { status: 201 });
}

/** The request that registers one map before its parts are sent. */
function isCreate(call: Call) {
  return call.method === "POST" && call.url.endsWith("/artifacts");
}

function apiError(status: number, code: string, message = code) {
  return Response.json({ error: { code, message, requestId: "req-1" } }, { status });
}

/** Default happy-path server; `override` may answer a call first. */
function server(override?: (call: Call) => Response | undefined): Handler {
  return (call) => {
    const answer = override?.(call);
    if (answer) return answer;
    if (call.url.endsWith("/releases")) return Response.json({ id: "release-id" }, { status: 201 });
    if (isCreate(call)) return created();
    if (call.url.includes("/parts/")) return new Response(null, { status: 204 });
    return Response.json({ id: "artifact-id", status: "ready" });
  };
}

async function buildDirectory(files: Record<string, string>) {
  const directory = await mkdtemp(join(tmpdir(), "openrum-sourcemaps-"));
  for (const [name, contents] of Object.entries(files)) {
    const path = join(directory, name);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, contents);
  }
  return directory;
}

const map = JSON.stringify({ version: 3, sources: ["src/app.ts"], mappings: "AAAA" });

function silentLogger() {
  const lines: string[] = [];
  return {
    lines,
    logger: { info: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) },
  };
}

function options(outDir: string, extra: Partial<OpenRUMSourceMapOptions> = {}) {
  return {
    baseUrl: "https://rum.example/",
    projectId: "project",
    release: "web@1",
    outDir,
    token: "orut_test",
    retryDelayMs: 1,
    logger: silentLogger().logger,
    ...extra,
  } satisfies OpenRUMSourceMapOptions;
}

test("uploads maps through the API with a bearer token and removes them from the build", async (context) => {
  const directory = await buildDirectory({ "assets/app.js.map": map, "assets/app.js": "x" });
  const calls = mockFetch(context, server());

  const result = await uploadSourceMaps(options(directory));

  assert.equal(result.uploaded, 1);
  assert.equal(result.releaseId, "release-id");
  await assert.rejects(readFile(join(directory, "assets/app.js.map")), { code: "ENOENT" });
  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.url}`),
    [
      "POST https://rum.example/api/v1/projects/project/releases",
      "POST https://rum.example/api/v1/projects/project/releases/release-id/artifacts",
      "PUT https://rum.example/api/v1/projects/project/releases/release-id/artifacts/artifact-id/parts/1",
      "POST https://rum.example/api/v1/projects/project/releases/release-id/artifacts/artifact-id/complete",
    ],
  );
  for (const call of calls) {
    assert.equal(call.headers.get("authorization"), "Bearer orut_test");
    assert.equal(call.headers.get("cookie"), null);
    assert.equal(call.headers.get("x-csrf-token"), null);
  }
  const upload = calls.find((call) => call.method === "PUT")!;
  assert.equal(upload.headers.get("content-type"), "application/octet-stream");
  assert.equal(Buffer.from(upload.bytes).toString(), map);
  assert.equal(JSON.parse(calls[1]!.body).artifactName, "assets/app.js.map");
});

test("falls back to the deprecated session cookie and CSRF token", async (context) => {
  const directory = await buildDirectory({ "app.js.map": map });
  const calls = mockFetch(context, server());
  const { lines, logger } = silentLogger();
  const previous = process.env.OPENRUM_UPLOAD_TOKEN;
  delete process.env.OPENRUM_UPLOAD_TOKEN;
  context.after(() => {
    if (previous !== undefined) process.env.OPENRUM_UPLOAD_TOKEN = previous;
  });

  await uploadSourceMaps(
    options(directory, { token: undefined, sessionCookie: "s", csrfToken: "c", logger }),
  );

  assert.equal(calls[0]!.headers.get("x-csrf-token"), "c");
  assert.match(calls[0]!.headers.get("cookie") ?? "", /openrum_session=s/);
  assert.equal(calls[0]!.headers.get("authorization"), null);
  assert.ok(lines.some((line) => /deprecated/.test(line)));
});

test("requires a token or a session with a clear error", async () => {
  const previous = process.env.OPENRUM_UPLOAD_TOKEN;
  delete process.env.OPENRUM_UPLOAD_TOKEN;
  try {
    await assert.rejects(
      uploadSourceMaps(options("dist", { token: undefined })),
      /requires an upload token.*OPENRUM_UPLOAD_TOKEN/,
    );
  } finally {
    if (previous !== undefined) process.env.OPENRUM_UPLOAD_TOKEN = previous;
  }
});

test("joins the URL prefix before the build-relative path", async (context) => {
  const directory = await buildDirectory({ "assets/index-abc.js.map": map });
  const calls = mockFetch(context, server());

  await uploadSourceMaps(options(directory, { urlPrefix: "/static//app" }));

  const create = calls.find(isCreate)!;
  assert.equal(JSON.parse(create.body).artifactName, "static/app/assets/index-abc.js.map");
  assert.equal(normalizeUrlPrefix(undefined), "");
  assert.equal(normalizeUrlPrefix("/"), "");
  assert.equal(normalizeUrlPrefix("./static\\app/"), "static/app/");
  assert.equal(normalizeUrlPrefix("https://cdn.example.com/static/app/?v=1"), "static/app/");
});

test("skips maps the server already stores with the same checksum", async (context) => {
  const directory = await buildDirectory({ "a.js.map": map, "b.js.map": map });
  const calls = mockFetch(
    context,
    server((call) =>
      isCreate(call) && JSON.parse(call.body).artifactName === "a.js.map"
        ? Response.json({ artifact: { id: "a" }, skipped: true })
        : undefined,
    ),
  );

  const result = await uploadSourceMaps(options(directory));

  assert.equal(result.skipped, 1);
  assert.equal(result.uploaded, 1);
  assert.equal(calls.filter((call) => call.method === "PUT").length, 1);
  assert.equal(calls.filter((call) => call.url.endsWith("/complete")).length, 1);
});

test("retries a transient 503 and then succeeds", async (context) => {
  const directory = await buildDirectory({ "app.js.map": map });
  let creates = 0;
  mockFetch(
    context,
    server((call) => {
      if (!isCreate(call)) return undefined;
      creates += 1;
      return creates === 1 ? apiError(503, "OBJECT_STORAGE_UNAVAILABLE") : undefined;
    }),
  );

  const result = await uploadSourceMaps(options(directory));

  assert.equal(creates, 2);
  assert.equal(result.uploaded, 1);
});

test("sends a map in the parts the server asks for", async (context) => {
  const contents = "x".repeat(10);
  const directory = await buildDirectory({ "app.js.map": contents });
  const calls = mockFetch(
    context,
    server((call) => (isCreate(call) ? created("artifact-id", 4, 3) : undefined)),
  );

  const result = await uploadSourceMaps(options(directory));

  const parts = calls.filter((call) => call.method === "PUT");
  assert.deepEqual(
    parts.map((call) => [call.url.replace(/.*\/parts\//, ""), call.bytes.byteLength]),
    [
      ["1", 4],
      ["2", 4],
      ["3", 2],
    ],
  );
  assert.equal(parts.map((call) => Buffer.from(call.bytes).toString()).join(""), contents);
  assert.equal(result.uploaded, 1);
});

test("waits for a busy server beyond the failure retries", async (context) => {
  const directory = await buildDirectory({ "app.js.map": map });
  let parts = 0;
  mockFetch(
    context,
    server((call) => {
      if (call.method !== "PUT") return undefined;
      parts += 1;
      if (parts > 4) return undefined;
      const busy = apiError(429, "UPLOAD_BUSY");
      busy.headers.set("Retry-After", "0");
      return busy;
    }),
  );

  const result = await uploadSourceMaps(options(directory));

  assert.equal(parts, 5);
  assert.equal(result.uploaded, 1);
});

test("explains an OpenRUM server that predates uploads through the API", async (context) => {
  const directory = await buildDirectory({ "a.js.map": map, "b.js.map": map });
  let creates = 0;
  mockFetch(
    context,
    server((call) => {
      if (!isCreate(call)) return undefined;
      creates += 1;
      return new Response("Method Not Allowed", { status: 405 });
    }),
  );

  const error = await uploadSourceMaps(options(directory, { concurrency: 1 })).catch(
    (e: unknown) => e,
  );

  assert.ok(error instanceof OpenRUMUploadError);
  assert.equal(creates, 1, "the second map is not attempted");
  assert.match(error.result.files[0]!.error ?? "", /upgrade the OpenRUM server.*0\.1\.4/);
});

test("names the unreachable server instead of a bare fetch failure", async (context) => {
  const directory = await buildDirectory({ "app.js.map": map });
  mockFetch(context, () => {
    throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
  });

  await assert.rejects(
    uploadSourceMaps(options(directory, { retries: 0 })),
    /could not reach https:\/\/rum\.example\/ \(ECONNREFUSED\)/,
  );
});

test("retries network errors at most twice", async (context) => {
  const directory = await buildDirectory({ "app.js.map": map });
  let uploads = 0;
  mockFetch(
    context,
    server((call) => {
      if (call.method !== "PUT") return undefined;
      uploads += 1;
      throw new TypeError("fetch failed");
    }),
  );

  await assert.rejects(uploadSourceMaps(options(directory)), OpenRUMUploadError);
  assert.equal(uploads, 3);
});

test("does not retry a 400 validation error and reports the failure", async (context) => {
  const directory = await buildDirectory({ "app.js.map": map });
  let creates = 0;
  mockFetch(
    context,
    server((call) => {
      if (!isCreate(call)) return undefined;
      creates += 1;
      return apiError(400, "VALIDATION_ERROR", "artifactName is invalid");
    }),
  );
  const { lines, logger } = silentLogger();

  const error = await uploadSourceMaps(options(directory, { logger })).catch((e: unknown) => e);

  assert.ok(error instanceof OpenRUMUploadError);
  assert.equal(creates, 1);
  assert.equal(error.result.failed, 1);
  assert.match(error.message, /failed for 1 of 1 file/);
  assert.ok(lines.some((line) => /0 uploaded, 0 skipped \(unchanged\), 1 failed/.test(line)));
  assert.ok(lines.some((line) => /app\.js\.map: artifactName is invalid/.test(line)));
});

test("fails a changed map with ARTIFACT_EXISTS unless replace is set", async (context) => {
  const directory = await buildDirectory({ "app.js.map": map, "vendor.js.map": map });
  const bodies: Record<string, unknown>[] = [];
  mockFetch(
    context,
    server((call) => {
      if (!isCreate(call)) return undefined;
      const body = JSON.parse(call.body) as Record<string, unknown>;
      bodies.push(body);
      if (body.artifactName === "app.js.map" && body.replace !== true)
        return apiError(409, "ARTIFACT_EXISTS", "artifact already exists");
      return undefined;
    }),
  );

  const error = await uploadSourceMaps(options(directory)).catch((e: unknown) => e);
  assert.ok(error instanceof OpenRUMUploadError);
  assert.equal(error.result.uploaded, 1);
  assert.equal(error.result.failed, 1);
  const failure = error.result.files.find((file) => file.status === "failed")!;
  assert.equal(failure.artifactName, "app.js.map");
  assert.match(failure.error ?? "", /replace: true/);

  const replaced = await buildDirectory({ "app.js.map": map });
  bodies.length = 0;
  const result = await uploadSourceMaps(options(replaced, { replace: true }));
  assert.equal(result.uploaded, 1);
  assert.equal(bodies[0]!.replace, true);
});

test("stops after a fatal storage error instead of repeating it for every map", async (context) => {
  const directory = await buildDirectory({ "a.js.map": map, "b.js.map": map, "c.js.map": map });
  let creates = 0;
  mockFetch(
    context,
    server((call) => {
      if (!isCreate(call)) return undefined;
      creates += 1;
      return apiError(503, "OBJECT_STORAGE_NOT_CONFIGURED", "object storage is not configured");
    }),
  );

  const error = await uploadSourceMaps(options(directory, { concurrency: 1 })).catch(
    (e: unknown) => e,
  );
  assert.ok(error instanceof OpenRUMUploadError);
  assert.equal(creates, 1);
  assert.equal(error.result.failed, 3);
});

test("strips sourceMappingURL comments from emitted scripts and styles", async (context) => {
  const directory = await buildDirectory({
    "assets/app.js": "console.log(1);\n//# sourceMappingURL=app.js.map\n",
    "assets/app.js.map": map,
    "assets/worker.mjs": "export {};\n//# sourceMappingURL=worker.mjs.map",
    "assets/app.css": "a{color:red}\n/*# sourceMappingURL=app.css.map */\n",
    "assets/keep.txt": "//# sourceMappingURL=untouched\n",
  });
  mockFetch(context, server());

  await uploadSourceMaps(options(directory));

  assert.equal(await readFile(join(directory, "assets/app.js"), "utf8"), "console.log(1);\n");
  assert.equal(await readFile(join(directory, "assets/worker.mjs"), "utf8"), "export {};\n");
  assert.equal(await readFile(join(directory, "assets/app.css"), "utf8"), "a{color:red}\n");
  assert.equal(
    await readFile(join(directory, "assets/keep.txt"), "utf8"),
    "//# sourceMappingURL=untouched\n",
  );
  assert.equal(
    removeSourceMappingComments('const s = "//# sourceMappingURL=x";\n'),
    'const s = "//# sourceMappingURL=x";\n',
  );
});

test("rejects maps larger than 64 MiB before contacting the server", async (context) => {
  const directory = await buildDirectory({ "small.js.map": map });
  await writeFile(join(directory, "huge.js.map"), Buffer.alloc(64 * 1024 * 1024 + 1));
  const calls = mockFetch(context, server());

  const error = await uploadSourceMaps(options(directory)).catch((e: unknown) => e);

  assert.ok(error instanceof OpenRUMUploadError);
  const huge = error.result.files.find((file) => file.artifactName === "huge.js.map")!;
  assert.equal(huge.status, "failed");
  assert.match(huge.error ?? "", /64 MiB/);
  assert.equal(error.result.uploaded, 1);
  assert.equal(calls.filter(isCreate).length, 1, "the oversized map is never registered");
  await assert.rejects(readFile(join(directory, "huge.js.map")), { code: "ENOENT" });
});

test("removes maps before a failed API call", async (context) => {
  const directory = await buildDirectory({ "app.js.map": "map" });
  mockFetch(context, () => apiError(401, "INVALID_UPLOAD_TOKEN", "invalid upload token"));

  await assert.rejects(
    uploadSourceMaps(options(directory)),
    /for project project at https:\/\/rum\.example\/:.*invalid upload token/,
  );
  await assert.rejects(readFile(join(directory, "app.js.map")), { code: "ENOENT" });
});

test("validateOptions lists missing fields with their environment variables", () => {
  assert.throws(
    () => validateOptions({ baseUrl: "", projectId: "", release: "", token: "orut_test" }),
    /baseUrl \(OPENRUM_BASE_URL.*projectId \(OPENRUM_PROJECT_ID\).*release \(OPENRUM_RELEASE\)/,
  );
});

test("vite plugin defers validation until build and skips upload when the build failed", async () => {
  const { lines, logger } = silentLogger();
  // Creating the plugin during `vite dev` / `vite preview` does not throw when
  // options are incomplete; validation happens in configResolved (apply: "build").
  const incomplete = openRUMSourceMaps({ baseUrl: "", projectId: "", release: "", token: "" });
  assert.equal(incomplete.apply, "build");

  const plugin = openRUMSourceMaps({
    baseUrl: "https://rum.example",
    projectId: "project",
    release: "web@1",
    token: "orut_test",
    logger,
  });
  const configResolved = plugin.configResolved as (config: unknown) => void;
  configResolved({ root: tmpdir(), build: { outDir: "nonexistent-openrum-dir" }, logger });
  const buildEnd = plugin.buildEnd as (error?: Error) => void;
  buildEnd(new Error("compile failed"));
  const closeBundle = plugin.closeBundle as () => Promise<void>;
  await closeBundle();
  assert.equal(lines.length, 0, "does not print 'no Source Maps found' after a failed build");
});

test("uploadDSYMSymbols uploads a pre-extracted openrum-dsym-v1 file with artifactType dsym", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "openrum-dsym-"));
  const file = join(dir, "MyApp.openrum-dsym.json");
  await writeFile(
    file,
    JSON.stringify({
      format: "openrum-dsym-v1",
      image: "MyApp",
      uuid: "A1B2C3D4-E5F6-7890-ABCD-EF0123456789",
      arch: "arm64",
      symbols: [{ offset: 4096, symbol: "CheckoutViewController.pay()" }],
    }),
  );

  const calls = mockFetch(t, (call) => {
    if (call.url.endsWith("/releases")) {
      return new Response(JSON.stringify({ id: "rel_ios" }), { status: 201 });
    }
    if (call.url.endsWith("/artifacts")) {
      return new Response(
        JSON.stringify({ artifact: { id: "art_dsym" }, partSize: 1024 * 1024, partCount: 1 }),
        { status: 201 },
      );
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });

  const { logger } = silentLogger();
  const result = await uploadDSYMSymbols({
    baseUrl: "https://rum.example",
    projectId: "ios-proj",
    release: "1.4.0",
    dist: "42",
    file,
    token: "orut_test",
    logger,
  });

  assert.equal(result.uploaded, 1);
  assert.equal(result.failed, 0);
  const artifactCall = calls.find((c) => c.url.endsWith("/artifacts"));
  assert.ok(artifactCall);
  const payload = JSON.parse(artifactCall.body) as { artifactName: string; artifactType: string };
  assert.equal(payload.artifactName, "MyApp.openrum-dsym.json");
  assert.equal(payload.artifactType, "dsym");
});

test("uploadDSYMSymbols rejects malformed JSON symbol files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openrum-dsym-bad-"));
  const file = join(dir, "bad.json");
  await writeFile(file, JSON.stringify({ format: "wrong-v1" }));
  const { logger } = silentLogger();
  await assert.rejects(
    uploadDSYMSymbols({
      baseUrl: "https://rum.example",
      projectId: "ios-proj",
      release: "1.4.0",
      file,
      token: "orut_test",
      logger,
    }),
    /openrum-dsym-v1/,
  );
});
