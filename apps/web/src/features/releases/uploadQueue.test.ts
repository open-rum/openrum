import { describe, expect, it, vi } from "vitest";
import { HTTPError } from "@/lib/auth/session";
import { MAX_ARTIFACT_BYTES, type Artifact } from "@/lib/api/releases";
import {
  artifactNameFor,
  describeUploadError,
  normalizeUrlPrefix,
  planUploads,
  runWithConcurrency,
  selectedFilesFrom,
  summarizeUploads,
  uploadOne,
  type UploadDeps,
  type UploadItem,
} from "./uploadQueue";

function mapFile(name: string, options: { size?: number; folderPath?: string } = {}) {
  const file = new File(["{}"], name, { type: "application/json" });
  if (options.size !== undefined) Object.defineProperty(file, "size", { value: options.size });
  if (options.folderPath !== undefined)
    Object.defineProperty(file, "webkitRelativePath", { value: options.folderPath });
  return file;
}

function artifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "artifact-1",
    releaseId: "release-1",
    artifactName: "assets/app.js.map",
    sizeBytes: 2,
    status: "ready",
    createdAt: "2026-09-30T00:00:00Z",
    updatedAt: "2026-09-30T00:00:00Z",
    ...overrides,
  };
}

function created(partSize = 8 * 1024 * 1024, partCount = 1) {
  return {
    artifact: artifact({ status: "pending" }),
    skipped: false as const,
    partSize,
    partCount,
  };
}

function deps(overrides: Partial<UploadDeps> = {}): UploadDeps {
  return {
    hash: vi.fn(async () => "a".repeat(64)),
    create: vi.fn(async () => created()),
    putPart: vi.fn(async (_artifactId, _part, _bytes, onProgress) => {
      onProgress(0.5);
      onProgress(1);
    }),
    complete: vi.fn(async () => artifact()),
    wait: vi.fn(async () => undefined),
    ...overrides,
  };
}

function track() {
  const patches: Partial<UploadItem>[] = [];
  const state: Partial<UploadItem> = {};
  return {
    patches,
    state,
    update: (patch: Partial<UploadItem>) => {
      patches.push(patch);
      Object.assign(state, patch);
    },
  };
}

describe("artifact naming", () => {
  it("normalizes the URL path prefix like the Vite plugin", () => {
    expect(normalizeUrlPrefix("")).toBe("");
    expect(normalizeUrlPrefix("  /static/app  ")).toBe("static/app/");
    expect(normalizeUrlPrefix("static//app///")).toBe("static/app/");
    expect(normalizeUrlPrefix("https://cdn.example.com/static/app/?v=1#top")).toBe("static/app/");
    expect(normalizeUrlPrefix("./static\\app")).toBe("static/app/");
  });

  it("joins the prefix with the path relative to the build output", () => {
    expect(artifactNameFor("assets/app.js.map", "")).toBe("assets/app.js.map");
    expect(artifactNameFor("assets/app.js.map", "static/app")).toBe("static/app/assets/app.js.map");
    expect(artifactNameFor("./assets\\app.js.map", "/cdn/")).toBe("cdn/assets/app.js.map");
  });

  it("keeps folder structure below the chosen folder and ignores non-map files", () => {
    const { files, ignored } = selectedFilesFrom([
      mapFile("index-abc.js.map", { folderPath: "dist/assets/index-abc.js.map" }),
      mapFile("index-abc.js", { folderPath: "dist/assets/index-abc.js" }),
      mapFile("vendor.js.map", { folderPath: "dist/assets/chunks/vendor.js.map" }),
    ]);
    expect(files.map((file) => file.relativePath)).toEqual([
      "assets/chunks/vendor.js.map",
      "assets/index-abc.js.map",
    ]);
    expect(ignored).toBe(1);
  });

  it("uses the file name for individually picked files", () => {
    const { files } = selectedFilesFrom([mapFile("app.js.map")]);
    expect(files[0].relativePath).toBe("app.js.map");
  });
});

describe("upload planning", () => {
  it("rejects oversized files and duplicate names before hashing", () => {
    const items = planUploads(
      [
        { file: mapFile("a.js.map"), relativePath: "a.js.map" },
        {
          file: mapFile("big.js.map", { size: MAX_ARTIFACT_BYTES + 1 }),
          relativePath: "big.js.map",
        },
        { file: mapFile("a.js.map"), relativePath: "a.js.map" },
      ],
      "static/",
    );
    expect(items.map((item) => [item.artifactName, item.status, item.error?.code])).toEqual([
      ["static/a.js.map", "waiting", undefined],
      ["static/big.js.map", "failed", "ARTIFACT_TOO_LARGE"],
      ["static/a.js.map", "failed", "DUPLICATE_NAME"],
    ]);
    expect(items[1].error?.message).toContain("64 MiB");
  });
});

describe("error messages", () => {
  const cases: Array<[string, string, boolean]> = [
    ["OBJECT_STORAGE_NOT_CONFIGURED", "实例尚未配置对象存储", false],
    ["OBJECT_STORAGE_UNAVAILABLE", "对象存储暂时不可用", false],
    ["ARTIFACT_MISMATCH", "SHA-256", false],
    ["ARTIFACT_EXISTS", "可替换", true],
    ["ARTIFACT_TOO_LARGE", "64 MiB", false],
  ];
  it.each(cases)("explains %s", (code, text, canReplace) => {
    const failure = describeUploadError(new HTTPError(400, code, "req", "server text"));
    expect(failure.code).toBe(code);
    expect(failure.message).toContain(text);
    expect(failure.canReplace).toBe(canReplace);
  });

  it("blames the connection to OpenRUM, not bucket CORS, when a part cannot be sent", () => {
    const failure = describeUploadError(new HTTPError(0, "NETWORK_ERROR", "", "offline"));
    expect(failure.message).toContain("OpenRUM 服务端");
    expect(failure.message).not.toContain("CORS");
  });

  it("falls back to the server message for unknown codes", () => {
    expect(describeUploadError(new HTTPError(500, "BOOM", "", "服务端错误")).message).toBe(
      "服务端错误",
    );
  });
});

describe("uploadOne", () => {
  it("hashes, registers, uploads with progress and completes", async () => {
    const dependencies = deps();
    const tracker = track();
    await uploadOne(
      { file: mapFile("app.js.map"), artifactName: "assets/app.js.map" },
      dependencies,
      tracker.update,
    );
    expect(dependencies.create).toHaveBeenCalledWith({
      artifactName: "assets/app.js.map",
      sha256: "a".repeat(64),
      sizeBytes: 2,
    });
    expect(tracker.patches.map((patch) => patch.status).filter(Boolean)).toEqual([
      "hashing",
      "uploading",
      "verifying",
      "ready",
    ]);
    expect(tracker.patches.some((patch) => patch.progress === 0.5)).toBe(true);
    expect(dependencies.complete).toHaveBeenCalledWith("artifact-1");
  });

  it("skips identical content without uploading", async () => {
    const dependencies = deps({
      create: vi.fn(async () => ({ artifact: artifact(), skipped: true as const })),
    });
    const tracker = track();
    await uploadOne(
      { file: mapFile("a.map"), artifactName: "a.map" },
      dependencies,
      tracker.update,
    );
    expect(tracker.state.status).toBe("skipped");
    expect(dependencies.putPart).not.toHaveBeenCalled();
    expect(dependencies.complete).not.toHaveBeenCalled();
  });

  it("offers replacement for ARTIFACT_EXISTS and retries with replace:true", async () => {
    const create = vi
      .fn<UploadDeps["create"]>()
      .mockRejectedValueOnce(new HTTPError(409, "ARTIFACT_EXISTS", "", "exists"))
      .mockResolvedValueOnce(created());
    const dependencies = deps({ create });
    const tracker = track();
    const item = { file: mapFile("a.map"), artifactName: "a.map" };
    await uploadOne(item, dependencies, tracker.update);
    expect(tracker.state.status).toBe("failed");
    expect(tracker.state.error?.canReplace).toBe(true);

    await uploadOne(item, dependencies, tracker.update, { replace: true });
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ replace: true }));
    expect(tracker.state.status).toBe("ready");
    expect(tracker.state.error).toBeUndefined();
  });

  it("sends the parts the server asks for and reports progress over the whole file", async () => {
    const file = new File(["0123456789"], "big.js.map");
    const sent: string[] = [];
    const dependencies = deps({
      create: vi.fn(async () => created(4, 3)),
      putPart: vi.fn(async (_artifactId, part, bytes, onProgress) => {
        sent.push(`${part}:${await bytes.text()}`);
        onProgress(1);
      }),
    });
    const tracker = track();
    await uploadOne({ file, artifactName: "big.js.map" }, dependencies, tracker.update);
    expect(sent).toEqual(["1:0123", "2:4567", "3:89"]);
    const progress = tracker.patches.flatMap((patch) =>
      patch.progress === undefined ? [] : [patch.progress],
    );
    expect(progress).toContain(0.4);
    expect(progress).toContain(0.8);
    expect(tracker.state.status).toBe("ready");
  });

  it("waits while the server is busy instead of failing the file", async () => {
    const putPart = vi
      .fn<UploadDeps["putPart"]>()
      .mockRejectedValueOnce(new HTTPError(429, "UPLOAD_BUSY", "", "busy"))
      .mockResolvedValueOnce(undefined);
    const dependencies = deps({ putPart });
    const tracker = track();
    await uploadOne(
      { file: mapFile("a.map"), artifactName: "a.map" },
      dependencies,
      tracker.update,
    );
    expect(putPart).toHaveBeenCalledTimes(2);
    expect(dependencies.wait).toHaveBeenCalledTimes(1);
    expect(tracker.state.status).toBe("ready");
  });

  it("shows the artifact error message when completion leaves it failed", async () => {
    const dependencies = deps({
      complete: vi.fn(async () =>
        artifact({ status: "failed", errorMessage: "不是有效的 Source Map" }),
      ),
    });
    const tracker = track();
    await uploadOne(
      { file: mapFile("a.map"), artifactName: "a.map" },
      dependencies,
      tracker.update,
    );
    expect(tracker.state.status).toBe("failed");
    expect(tracker.state.error?.message).toBe("不是有效的 Source Map");
  });

  it("maps ARTIFACT_MISMATCH from completion", async () => {
    const dependencies = deps({
      complete: vi.fn(async () => {
        throw new HTTPError(422, "ARTIFACT_MISMATCH", "", "mismatch");
      }),
    });
    const tracker = track();
    await uploadOne(
      { file: mapFile("a.map"), artifactName: "a.map" },
      dependencies,
      tracker.update,
    );
    expect(tracker.state.error?.code).toBe("ARTIFACT_MISMATCH");
  });

  it("never hashes a file over the limit", async () => {
    const dependencies = deps();
    const tracker = track();
    await uploadOne(
      { file: mapFile("big.map", { size: MAX_ARTIFACT_BYTES + 1 }), artifactName: "big.map" },
      dependencies,
      tracker.update,
    );
    expect(dependencies.hash).not.toHaveBeenCalled();
    expect(tracker.state.error?.code).toBe("ARTIFACT_TOO_LARGE");
  });
});

describe("runWithConcurrency", () => {
  it("keeps at most the limit in flight and processes every item", async () => {
    let inFlight = 0;
    let peak = 0;
    const done: number[] = [];
    await runWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (value) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, value % 3));
      inFlight -= 1;
      done.push(value);
    });
    expect(peak).toBe(3);
    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("handles an empty list", async () => {
    const worker = vi.fn(async () => undefined);
    await runWithConcurrency([], 3, worker);
    expect(worker).not.toHaveBeenCalled();
  });
});

describe("summarizeUploads", () => {
  it("counts terminal and active states", () => {
    const base = {
      file: mapFile("a.map"),
      relativePath: "a.map",
      artifactName: "a.map",
      progress: 0,
    };
    expect(
      summarizeUploads([
        { ...base, id: "1", status: "ready" },
        { ...base, id: "2", status: "skipped" },
        { ...base, id: "3", status: "failed" },
        { ...base, id: "4", status: "uploading" },
      ]),
    ).toEqual({ ready: 1, skipped: 1, failed: 1, active: 1 });
  });
});
