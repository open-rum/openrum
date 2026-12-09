import type { Page, Route } from "@playwright/test";

// API answers for the Console journeys in this directory. Unknown paths get a 404 so a
// journey that starts depending on a new endpoint fails loudly instead of silently.

export const projectId = "018f4d9c-83a1-76c9-81c2-3020ab667090";
const organizationId = "018f4d9c-83a1-76c9-81c2-3020ab667091";
const now = "2026-09-03T00:00:00.000Z";

export async function mockOpenRUM(page: Page, options: { projectExists?: boolean } = {}) {
  let projectCreated = options.projectExists ?? false;
  let queryable = options.projectExists ?? false;
  // Source Map artifacts keyed by id. Creation records the artifactName the Console actually
  // sends, so a naming bug (e.g. dropping the folder path) shows up in the artifact list.
  const artifacts = new Map<string, ReturnType<typeof artifact>>();
  const projectSettings: MutableProject = { ...defaultProjectSettings };
  const role = "owner";

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/api/v1/setup/status") return json(route, { initialized: true });
    if (path === "/api/v1/auth/me")
      return json(route, {
        userId: "018f4d9c-83a1-76c9-81c2-3020ab667092",
        email: "e2e@openrum.local",
        displayName: "E2E Owner",
      });
    if (path === "/api/v1/storage-pressure")
      return json(route, {
        mode: "normal",
        level: "normal",
        usedPercent: 42,
        automaticSamplingActive: false,
        automaticSamplingRate: null,
        ingestBlocked: false,
        observedAt: now,
      });
    if (path === "/api/v1/organizations")
      return json(route, {
        organizations: [
          {
            id: organizationId,
            name: "E2E Organization",
            slug: "e2e-organization",
            role,
            createdAt: now,
            updatedAt: now,
          },
        ],
      });
    if (path === `/api/v1/organizations/${organizationId}/projects`) {
      if (request.method() === "POST") {
        projectCreated = true;
        Object.assign(projectSettings, request.postDataJSON() as Partial<MutableProject>);
        return json(route, project(true, role, projectSettings), 201);
      }
      return json(route, {
        projects: projectCreated ? [project(false, role, projectSettings)] : [],
      });
    }
    if (path === `/api/v1/projects/${projectId}`)
      return json(route, project(false, role, projectSettings));
    if (path === `/api/v1/projects/${projectId}/connection-status`)
      return json(route, {
        keyConfigured: true,
        lastSdkSeenAt: queryable ? now : null,
        lastEventReceivedAt: queryable ? now : null,
        lastEventQueryableAt: queryable ? now : null,
        lastRejectReason: null,
        lastRejectAt: null,
      });
    if (path === `/api/v1/projects/${projectId}/test-event`) {
      queryable = true;
      return json(
        route,
        { eventId: "018f4d9c-83a1-76c9-81c2-3020ab667093", status: "accepted", acceptedAt: now },
        202,
      );
    }
    if (path === `/api/v1/organizations/${organizationId}/members`)
      return json(route, {
        members: [
          {
            userId: "018f4d9c-83a1-76c9-81c2-3020ab667092",
            email: "e2e@openrum.local",
            displayName: "E2E Owner",
            role: "owner",
            createdAt: now,
            updatedAt: now,
          },
        ],
      });
    if (path.startsWith(`/api/v1/projects/${projectId}/issues/`)) {
      const suffix = decodeURIComponent(path.slice(`/api/v1/projects/${projectId}/issues/`.length));
      const fingerprint = suffix.replace(/\/events$/, "");
      if (suffix.endsWith("/events")) return json(route, { events: [eventDetail(fingerprint)] });
      const issue =
        issues().issues.find((item) => item.fingerprint === fingerprint) ?? issues().issues[0];
      return json(route, {
        issue,
        trend: [
          { bucket: "2026-09-02T22:00:00.000Z", events: 14, users: 9, sessions: 10 },
          { bucket: "2026-09-02T23:00:00.000Z", events: 28, users: 16, sessions: 18 },
          { bucket: now, events: 42, users: 21, sessions: 24 },
        ],
        facets: issues().facets,
      });
    }
    if (path.startsWith(`/api/v1/projects/${projectId}/behavior/sessions/`))
      return json(route, sessionTimeline(url.searchParams));
    if (path.startsWith("/api/v1/events/")) return json(route, eventDetail("v1:e2e-0", true));
    if (path === `/api/v1/projects/${projectId}/dashboards`) return json(route, { dashboards: [] });
    if (path === `/api/v1/projects/${projectId}/sourcemaps/status`)
      return json(route, {
        storage: "ready",
        maxArtifactBytes: 67108864,
        remapWindowDays: 7,
      });
    if (path === `/api/v1/projects/${projectId}/upload-tokens`)
      return json(route, { tokens: [], canManage: true });
    if (path === `/api/v1/projects/${projectId}/releases`)
      return json(route, { releases: [release(artifacts)], nextCursor: null });
    if (
      path === `/api/v1/projects/${projectId}/releases/release-e2e/artifacts` &&
      request.method() === "POST"
    ) {
      const body = request.postDataJSON() as {
        artifactName: string;
        sha256: string;
        sizeBytes: number;
        replace?: boolean;
      };
      const existing = [...artifacts.values()].find(
        (item) => item.artifactName === body.artifactName,
      );
      if (existing?.status === "ready" && existing.sha256 === body.sha256)
        return json(route, { artifact: existing, skipped: true });
      if (existing?.status === "ready" && !body.replace)
        return json(
          route,
          {
            error: {
              code: "ARTIFACT_EXISTS",
              message: "an artifact with this name already exists",
              requestId: "e2e",
            },
          },
          409,
        );
      if (existing) artifacts.delete(existing.id);
      const created = {
        ...artifact(body.artifactName, `artifact-e2e-${artifacts.size + 1}`),
        sizeBytes: body.sizeBytes,
        sha256: body.sha256,
        status: "pending" as const,
      };
      artifacts.set(created.id, created);
      return json(
        route,
        { artifact: created, skipped: false, partSize: 8388608, partCount: 1 },
        201,
      );
    }
    if (path === `/api/v1/projects/${projectId}/releases/release-e2e/artifacts`) {
      return json(route, { artifacts: [...artifacts.values()] });
    }
    if (
      /\/releases\/release-e2e\/artifacts\/[^/]+\/parts\/\d+$/.test(path) &&
      request.method() === "PUT"
    )
      return route.fulfill({ status: 204 });
    const completeMatch = path.match(
      new RegExp(`^/api/v1/projects/${projectId}/releases/release-e2e/artifacts/([^/]+)/complete$`),
    );
    if (completeMatch) {
      const stored = artifacts.get(completeMatch[1]);
      if (!stored)
        return json(route, { error: { code: "NOT_FOUND", message: path, requestId: "e2e" } }, 404);
      const ready = { ...stored, status: "ready" as const };
      artifacts.set(ready.id, ready);
      return json(route, ready);
    }
    if (path === `/api/v1/projects/${projectId}/sourcemaps/test`)
      return json(route, {
        raw: "at OpenRUMTest (https://example.com/assets/app.js:1:482)",
        status: "mapped",
        frames: [
          {
            function: "OpenRUMTest",
            url: "https://example.com/assets/app.js",
            line: 1,
            column: 482,
            original: {
              source: "src/checkout/submit.ts",
              function: "submitOrder",
              line: 42,
              column: 11,
            },
          },
        ],
      });
    return json(route, { error: { code: "NOT_FOUND", message: path, requestId: "e2e" } }, 404);
  });
}

function sessionTimeline(parameters: URLSearchParams) {
  return {
    projectId,
    sessionId: "018f4d9c-83a1-76c9-81c2-3020ab667094",
    from: parameters.get("from") ?? "2026-09-02T23:45:00.000Z",
    to: parameters.get("to") ?? "2026-09-03T00:05:00.000Z",
    session: sessions().sessions[0],
    nextCursor: undefined,
    availability: {
      sampled: false,
      expiredLogs: false,
      timelineExact: true,
      replay: false,
    },
    truncated: false,
    events: [
      {
        eventId: "018f4d9c-83a1-76c9-81c2-3020ab667096",
        timestamp: "2026-09-02T23:58:00.000Z",
        kind: "page_view",
        title: "/checkout",
        route: "/checkout",
        attributes: {},
      },
      {
        eventId: "018f4d9c-83a1-76c9-81c2-3020ab667097",
        timestamp: "2026-09-02T23:59:00.000Z",
        kind: "click",
        title: "元素点击",
        route: "/checkout",
        attributes: { role: "button", name: "提交订单" },
      },
      {
        eventId: "018f4d9c-83a1-76c9-81c2-3020ab667093",
        timestamp: now,
        kind: "error",
        title: "TypeError",
        route: "/checkout",
        fingerprint: "v1:e2e-0",
        errorMessage: "checkout amount is undefined",
        attributes: {},
      },
    ],
  };
}

function sessions() {
  return {
    sessions: [
      {
        sessionId: "018f4d9c-83a1-76c9-81c2-3020ab667094",
        visitorId: "visitor_7fa2",
        startedAt: "2026-09-02T23:57:00.000Z",
        endedAt: now,
        durationSeconds: 180,
        events: 3,
        pageViews: 1,
        errors: 1,
        apiFailures: 1,
        customEvents: 1,
        environment: "production",
        release: "web@2026.09.03",
        browser: "Chrome",
        os: "macOS",
        deviceType: "desktop",
        country: "CN",
        entryRoute: "/checkout",
        exitRoute: "/checkout",
        slowestApiMs: 842,
        lcp: 2180,
        inp: 184,
        cls: 0.082,
      },
    ],
    page: 1,
    limit: 50,
    hasMore: false,
    facets: {
      environments: [{ value: "production", sessions: 1 }],
      releases: [{ value: "web@2026.09.03", sessions: 1 }],
      browsers: [{ value: "Chrome", sessions: 1 }],
      deviceTypes: [{ value: "desktop", sessions: 1 }],
      countries: [{ value: "CN", sessions: 1 }],
    },
  };
}

function release(artifacts: Map<string, { status: string }> = new Map()) {
  const all = [...artifacts.values()];
  return {
    id: "release-e2e",
    projectId,
    version: "web@2026.09.03",
    dist: "browser",
    commitSha: "a1b2c3d",
    deployedAt: now,
    createdAt: now,
    updatedAt: now,
    artifactCount: all.length,
    readyCount: all.filter((item) => item.status === "ready").length,
  };
}

function artifact(artifactName = "assets/app.js.map", id = "artifact-e2e") {
  return {
    id,
    releaseId: "release-e2e",
    artifactName,
    sizeBytes: 1048,
    sha256: "",
    status: "ready" as "pending" | "ready" | "failed",
    createdAt: now,
    updatedAt: now,
  };
}

function eventDetail(fingerprint: string, includeContext = false) {
  return {
    projectId,
    eventId: "018f4d9c-83a1-76c9-81c2-3020ab667093",
    timestamp: "2026-09-03T00:00:00.000Z",
    receivedAt: "2026-09-03T00:00:01.000Z",
    environment: "production",
    release: "web@2026.09.03",
    dist: "browser",
    sessionId: "018f4d9c-83a1-76c9-81c2-3020ab667094",
    visitorId: "visitor_7fa2",
    pageId: "018f4d9c-83a1-76c9-81c2-3020ab667095",
    pageUrl: "https://shop.example/checkout",
    route: "/checkout",
    browser: "Chrome",
    browserVersion: "128",
    os: "macOS",
    osVersion: "15.0",
    deviceType: "desktop",
    country: "CN",
    errorType: "TypeError",
    errorMessage: "checkout amount is undefined",
    originalStack: "at submit (https://shop.example/assets/checkout.js:1:482)",
    errorMechanism: "onerror",
    fingerprint,
    fingerprintVersion: 1,
    handled: false,
    // The Browser SDK folded 39 repeats of this error into the event.
    repeatCount: 40,
    breadcrumbs: includeContext
      ? [JSON.stringify({ category: "ui.click", message: "点击提交订单", timestamp: now })]
      : [],
    ingestFlags: [],
    availability: { stack: true, breadcrumbs: includeContext, visitor: true, release: true },
    relatedApis: includeContext
      ? [
          {
            eventId: "018f4d9c-83a1-76c9-81c2-3020ab667096",
            timestamp: now,
            method: "POST",
            url: "https://api.example/orders",
            status: 500,
            durationMs: 842,
            route: "/checkout",
          },
        ]
      : [],
    ...(includeContext
      ? {
          mappedStack: {
            raw: "at submit (https://shop.example/assets/checkout.js:1:482)",
            status: "mapped",
            frames: [
              {
                function: "submit",
                url: "https://shop.example/assets/checkout.js",
                line: 1,
                column: 482,
                original: {
                  source: "src/checkout/submit.ts",
                  function: "submitOrder",
                  line: 4,
                  column: 11,
                  sourceContent:
                    "export async function submitOrder() {\n  const cart = getCart();\n  const amount = cart.total;\n  return api.post('/orders', { amount });\n}",
                },
              },
            ],
          },
        }
      : {}),
  };
}

function issues() {
  const statuses = ["unresolved", "resolved", "ignored"] as const;
  return {
    issues: statuses.map((status, index) => ({
      fingerprint: `v1:e2e-${index}`,
      fingerprintVersion: 1,
      title: [
        "TypeError: checkout amount is undefined",
        "NetworkError: payment request failed",
        "ChunkLoadError: loading dashboard chunk",
      ][index],
      errorType: ["TypeError", "NetworkError", "ChunkLoadError"][index],
      events: 1240 - index * 310,
      users: 386 - index * 91,
      sessions: 412 - index * 87,
      firstSeenAt: `2026-09-0${index + 1}T08:00:00.000Z`,
      lastSeenAt: `2026-09-03T0${9 - index}:30:00.000Z`,
      status,
      assigneeUserId: null,
      resolvedInReleaseId: null,
    })),
    nextCursor: "eyJlIjozMDB9",
    facets: {
      environments: [{ value: "production", events: 2470, users: 702 }],
      releases: [{ value: "web@2026.09.03", events: 1900, users: 580 }],
      browsers: [
        { value: "Chrome", events: 2040, users: 640 },
        { value: "Safari", events: 430, users: 62 },
      ],
      deviceTypes: [
        { value: "desktop", events: 1820, users: 530 },
        { value: "mobile", events: 650, users: 172 },
      ],
      countries: [
        { value: "CN", events: 2010, users: 610 },
        { value: "US", events: 460, users: 92 },
      ],
    },
  };
}

// Everything PATCH /api/v1/projects/{id} can change. Held as one object so the
// mock can merge a partial payload the same way the server's COALESCE does.
type MutableProject = {
  name: string;
  slug: string;
  sdkPlatform: "javascript" | "react" | "vue" | "nextjs" | "nuxt" | "angular" | "svelte";
  allowedOrigins: string[];
  environment: string;
  environments: string[];
  retentionDays: number;
  eventSampleRate: number;
  apiSampleRate: number;
  errorSampleRate: number;
  ingestRateLimit: number | null;
  overLimitBehavior: "reject" | "sample";
  defaultIngestRateLimit: number;
  errorDedupeWindowMs: number | null;
  maxErrorsPerMinute: number | null;
  status: "active" | "disabled";
};

const defaultProjectSettings: MutableProject = {
  name: "Magic Moment H5",
  slug: "magic-moment-h5",
  sdkPlatform: "react",
  allowedOrigins: ["http://127.0.0.1:4174"],
  environment: "production",
  environments: ["production", "staging"],
  retentionDays: 14,
  eventSampleRate: 1,
  apiSampleRate: 0.2,
  errorSampleRate: 1,
  ingestRateLimit: null,
  overLimitBehavior: "reject",
  defaultIngestRateLimit: 5000,
  errorDedupeWindowMs: null,
  maxErrorsPerMinute: null,
  status: "active",
};

function project(
  includeKey: boolean,
  role: "owner" | "admin" | "member" | "viewer" = "owner",
  settings: MutableProject = defaultProjectSettings,
) {
  return {
    id: projectId,
    organizationId,
    ...settings,
    role,
    createdAt: now,
    updatedAt: now,
    ...(includeKey ? { writeKey: "orum_e2e_one_time_write_key" } : {}),
  };
}

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}
