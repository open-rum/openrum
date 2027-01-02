import { tr } from "@/i18n";
import type { InboundFilters, FilterStats } from "@/lib/api/filters";
import type { AccessToken } from "@/lib/api/accessTokens";
import type { AdminOverview, EmailStatus, ObjectStorageStatus } from "@/lib/api/admin";
import type { Project, createProject } from "@/lib/api/projects";
import { DEFAULT_RESOURCE_SAMPLE_RATE } from "@/lib/api/resources";
import type { UsageResponse } from "@/lib/api/usage";
import type { Release } from "@/lib/api/releases";
import { reactNative, wechatMiniProgram, openrum } from "../../../../versions.json";
import {
  examples,
  organizations,
  ago,
  organization,
  project as storefront,
  members,
  user,
  uuid,
  range,
  demoPlatformKind,
  MOBILE_DEMO_SPECS,
} from "./storefront";

export function usage(q: URLSearchParams, projectId?: string): UsageResponse {
  const { window, intervalSeconds, buckets } = range(q, projectId);
  const isNative = demoPlatformKind(projectId) !== "web";
  const eventTypes = isNative
    ? ["api", "page_view", "mobile_vital", "custom", "log", "error"]
    : ["api", "page_view", "resource", "custom", "web_vital", "log", "error"];
  const breakdown = eventTypes
    .filter((type) => !q.get("eventType") || q.get("eventType") === type)
    .flatMap((eventType, i) =>
      buckets.map((bucket, j) => {
        const events = Math.round((5400 + 1800 * Math.sin(j * 0.45) + j * 72) / (i + 1));
        return {
          eventType,
          bucket,
          events,
          bytes: events * (560 + i * 17),
          estimated: events,
          outcome: "accepted",
          reason: "",
        };
      }),
    );
  const accepted = breakdown.reduce((n, row) => n + row.events, 0);
  return {
    ...window,
    intervalSeconds,
    breakdown,
    totals: {
      accepted,
      estimated: accepted,
      sampled: 0,
      rejected: 0,
      failed: 0,
      bytes: breakdown.reduce((n, row) => n + row.bytes, 0),
    },
  };
}

// Edits last for this Playground document. Historical counts stay attached
// to the original IDs even when the current filter mode changes.
const inboundFilters: InboundFilters = {
  builtin: { bot: "enforced", extension: "dry_run", localhost: "off", legacy_browsers: "dry_run" },
  rules: [
    {
      id: "probe",
      kind: "user_agent",
      pattern: "*AcmeMonitor/*",
      mode: "enforced",
      note: tr("商城可用性探针"),
    },
    {
      id: "office",
      kind: "ip",
      pattern: "192.0.2.0/24",
      mode: "dry_run",
      note: tr("办公室出口网段"),
    },
    {
      id: "resize",
      kind: "error_message",
      pattern: "*ResizeObserver loop*",
      mode: "dry_run",
      note: tr("评估布局观察器告警的影响"),
    },
  ],
};

const savedFilters = new Map<string, InboundFilters>();
export function saveDemoFilters(id: string, input: InboundFilters) {
  savedFilters.set(id, input);
  return input;
}

function filterStats(week: boolean): FilterStats {
  const counts = (enforced: number, dry_run: number) => ({ enforced, dry_run });
  return {
    totals: week ? counts(14812, 2963) : counts(2186, 433),
    builtin: {
      bot: week ? counts(12972, 0) : counts(1907, 0),
      extension: week ? counts(0, 1268) : counts(0, 198),
      localhost: counts(0, 0),
      legacy_browsers: week ? counts(0, 652) : counts(0, 86),
    },
    rules: {
      probe: week ? counts(1840, 0) : counts(279, 0),
      office: week ? counts(0, 741) : counts(0, 111),
      resize: week ? counts(0, 302) : counts(0, 38),
    },
  };
}

const projects = examples.map(({ item }) => item);

export function listDemoProjects(orgId?: string) {
  return orgId ? projects.filter((p) => p.organizationId === orgId) : projects;
}

export function createDemoProject(
  organizationId: string,
  input: Parameters<typeof createProject>[1],
) {
  const index = 1000 + projects.length;
  const created: Project = {
    ...storefront,
    organizationId,
    id: uuid(index),
    slug: `demo-${index}`,
    name: input.name,
    description: input.description,
    sdkPlatform: input.sdkPlatform,
    allowedOrigins: input.allowedOrigins,
    environments: ["development", "test", "staging", "production"],
    revenueCurrency: "",
    eventSampleRate: input.eventSampleRate ?? 1,
    apiSampleRate: input.apiSampleRate ?? 0.2,
    errorSampleRate: input.errorSampleRate ?? 1,
    resourceSampleRate: input.resourceSampleRate ?? DEFAULT_RESOURCE_SAMPLE_RATE,
    createdAt: ago(0),
    updatedAt: ago(0),
  };
  projects.push(created);
  return { ...created, dsn: demoDSN(created) };
}

function demoDSN(project: Project) {
  return `https://demo@ingest.acme.example/${project === storefront ? "2" : project.id}`;
}

export function settings(
  path: string,
  q: URLSearchParams,
  projectId?: string,
  orgId?: string,
): unknown {
  const project = projects.find((item) => item.id === projectId) ?? storefront;
  const createdAt = ago(27000),
    lastUsedAt = ago(3);
  const pressure = {
    mode: "normal",
    level: "normal",
    usedPercent: 34,
    automaticSamplingActive: false,
    automaticSamplingRate: null,
    ingestBlocked: false,
    observedAt: ago(1),
  } as const;
  const version = { currentVersion: openrum, checkEnabled: false, checkStatus: "disabled" };
  const platformKind = demoPlatformKind(project.id);
  const releaseVersions =
    platformKind === "web"
      ? ["web@2.14.3", "web@2.14.2", "web@2.14.1"]
      : [...MOBILE_DEMO_SPECS[platformKind].releases];
  const releases: Release[] = releaseVersions.map((version, i) => {
    const deployedAt = ago(342 + i * 4320);
    return {
      id: uuid(80 + i),
      projectId: project.id,
      version,
      dist: "",
      commitSha: ["c712ae4", "b523fa1", "f16bc82"][i],
      deployedAt,
      createdAt: deployedAt,
      updatedAt: deployedAt,
      artifactCount: 3,
      readyCount: 3,
    };
  });
  if (path.startsWith("releases/") && path.endsWith("/artifacts")) {
    const artifactNames =
      platformKind === "ios"
        ? ["AcmeShop.app.dSYM.zip", "OpenRUM.framework.dSYM.zip", "CheckoutKit.framework.dSYM.zip"]
        : platformKind === "android"
          ? ["mapping.txt", "libcheckout-arm64-v8a.so.sym", "librender-arm64-v8a.so.sym"]
          : platformKind === "react-native"
            ? ["index.android.bundle.map", "main.jsbundle.map", "hermes-compose.map"]
            : platformKind === "wechat-miniprogram"
              ? [
                  "app-service.js.map",
                  "subpkg/checkout/app-service.js.map",
                  "subpkg/order/app-service.js.map",
                ]
              : [
                  "/assets/checkout-8f2a9c.js.map",
                  "/assets/vendor-8f2a9c.js.map",
                  "/assets/ProductGallery-8f2a9c.js.map",
                ];
    return {
      artifacts: artifactNames.map((artifactName, i) => ({
        id: uuid(90 + i),
        releaseId: path.split("/")[1],
        artifactName,
        sizeBytes: 854921 + i * 201267,
        status: "ready",
        updatedAt: createdAt,
        createdAt,
      })),
    };
  }
  switch (path) {
    case "auth/methods":
      return { local: true, providers: [] };
    case "admin/emergency-cleanup/jobs/latest":
      return { job: null };
    case "auth/me":
      return user;
    case "setup/status":
      return { initialized: true };
    case "auth/avatar/status":
      return { uploadAvailable: false, maxUploadBytes: 1048576, styles: [] };
    case "auth/identities":
      return { identities: [], hasPassword: true };
    case "storage-pressure":
      return pressure;
    case "system/version/current":
    case "system/version":
      return version;
    case "organizations":
      return { organizations };
    case "projects":
      return { projects: listDemoProjects(orgId) };
    case "members":
      return { members };
    case "join-requests":
      return { requests: [] };
    case "invitations":
      return { invitations: [], emailEnabled: true };
    case "":
      return project;
    case "environments":
      return {
        environments: project.environments.map((name, i) => ({
          name,
          lastSeenAt: ago(1 + i * 14),
        })),
      };
    case "connection-status":
      if (!examples.some((e) => e.item.id === project.id))
        return { keyConfigured: true, sdkConnected: false };
      return {
        keyConfigured: true,
        sdkConnected: true,
        lastSdkSeenAt: ago(0.1),
        lastMobile:
          platformKind === "harmonyos"
            ? {
                os: "HarmonyOS",
                osVersion: "5.1",
                model: "HUAWEI Mate 70",
                release: releaseVersions[0],
                environment: project.environment,
                sdkVersion: "0.0.0-dev",
              }
            : platformKind === "flutter"
              ? {
                  os: "Android",
                  osVersion: "15",
                  model: "Pixel 9 Pro",
                  release: releaseVersions[0],
                  dist: "flutter-380",
                  environment: project.environment,
                  sdkVersion: "0.0.0-dev",
                }
              : platformKind === "react-native"
                ? {
                    os: "Android",
                    osVersion: "15",
                    model: "Pixel 9 Pro",
                    release: releaseVersions[0],
                    dist: "android-240",
                    environment: project.environment,
                    sdkVersion: reactNative,
                  }
                : platformKind === "wechat-miniprogram"
                  ? {
                      os: "iOS",
                      osVersion: "18.3",
                      model: "iPhone 16 Pro",
                      release: releaseVersions[0],
                      dist: "",
                      environment: project.environment,
                      sdkVersion: wechatMiniProgram,
                    }
                  : undefined,
        lastEventReceivedAt: ago(0.2),
        lastEventQueryableAt: ago(0.3),
        lastRejectReason: null,
        lastRejectAt: null,
      };
    case "dashboards":
      return { dashboards: [] };
    case "me/access-tokens":
      return {
        tokens: [
          {
            id: uuid(62),
            organizationId: organization.id,
            organizationName: organization.name,
            name: "Cursor · MCP",
            tokenPrefix: "orum_demo",
            scopes: ["read"],
            projectIds: [project.id],
            createdAt,
            lastUsedAt,
          } satisfies AccessToken,
        ],
      };
    case "keys":
      return {
        keys: [
          {
            id: uuid(63),
            projectId: project.id,
            name: project === storefront ? "Storefront" : "Default",
            prefix: "demo",
            isDefault: true,
            createdAt,
            lastUsedAt,
            revokedAt: null,
            dsn: demoDSN(project),
          },
        ],
      };
    case "releases":
      return { releases };
    case "sourcemaps/status":
      return { storage: "ready" };
    case "upload-tokens":
      return {
        tokens: [
          {
            id: uuid(64),
            name: "GitHub Actions",
            tokenPrefix: "demo_ci",
            createdByName: user.displayName,
            createdAt,
            lastUsedAt: releases[0].createdAt,
          },
        ],
        canManage: true,
      };
    case "usage":
      return usage(q, project.id);
    case "filters":
      return savedFilters.get(project.id) ?? inboundFilters;
    case "filters/stats":
      return filterStats(q.get("window") === "7d");
    case "scrub-rules":
      return { sensitiveKeys: ["password", "token", "authorization"], patterns: [] };
    case "url-rules":
      return { rules: [] };
    case "api-capture":
      return { rules: [], retentionDays: 7, maxRules: 20, maxHeaders: 10 };
    case "replay-settings":
      return {
        settings: {
          enabled: true,
          errorSampleRate: 1,
          privacyMode: "balanced",
          maskSelectors: [],
          unmaskSelectors: [],
          blockSelectors: [],
          blockMedia: false,
          preErrorBufferSeconds: 60,
          postErrorCaptureSeconds: 30,
          maxSessionDurationSeconds: 300,
        },
        storageState: "ready",
        storageReady: true,
        retentionDays: 14,
        limits: {
          minPreErrorBufferSeconds: 15,
          maxPreErrorBufferSeconds: 120,
          minPostErrorCaptureSeconds: 0,
          maxPostErrorCaptureSeconds: 120,
          minMaxSessionDurationSeconds: 60,
          maxMaxSessionDurationSeconds: 1800,
          maxSelectorsPerList: 64,
        },
      };
    case "data-purge":
      return { projectId: project.id, status: "idle", attempts: 0, lastError: "" };
    case "admin/overview":
      return {
        version: openrum,
        environment: "production",
        deploymentMode: "kubernetes",
        startedAt: createdAt,
        uptimeSeconds: 27000 * 60,
        lastMigrationAt: createdAt,
        dependencies: ["PostgreSQL", "ClickHouse", "Kafka", "Redis"].map((label, i) => ({
          id: label.toLowerCase(),
          label,
          status: "healthy",
          latencyMs: i + 1,
          detail: "",
        })),
        pipeline: {
          latestEventAt: ago(0.1),
          kafkaLag: 0,
          failedJobs: 0,
          capacity: {
            ...pressure,
            status: "available",
            pressure: "normal",
            capacityBytes: 1e12,
            freeBytes: 6.6e11,
            usedBytes: 3.4e11,
            detail: "",
          },
        },
      } satisfies AdminOverview;
    case "admin/organizations":
      return {
        total: organizations.length,
        items: organizations.map((org) => {
          const items = listDemoProjects(org.id);
          return {
            ...org,
            isDefault: org.id === organization.id,
            memberCount: members.length,
            projectCount: items.length,
            projects: items,
          };
        }),
      };
    case "admin/users":
      return {
        total: members.length,
        items: members.map((m) => ({
          ...m,
          id: m.userId,
          name: m.displayName,
          status: "active",
          accessStatus: "approved",
          instanceRole: m === members[0] ? "instance_owner" : "",
          organizationCount: organizations.length,
        })),
      };
    case "admin/account-approvals":
      return { accounts: [] };
    case "admin/object-storage":
      return {
        provider: "s3",
        providerLabel: "Amazon S3",
        configured: true,
        region: "us-east-1",
        bucket: "acme-sourcemaps",
        endpoint: "https://s3.us-east-1.amazonaws.com",
        diagnosticPrefix: "health",
        credentialSource: "iam_role",
        maskedIdentity: "acme-***",
        managedBy: "deployment",
        testAvailable: true,
        managedSecretsAvailable: true,
        configurationSource: "deployment",
        deleteAllowed: true,
        artifactCount: 9,
        artifactBytes: 9535698,
      } satisfies ObjectStorageStatus;
    case "admin/email":
      return {
        configured: true,
        source: "managed",
        locked: false,
        managedSecretsAvailable: true,
        settings: {
          host: "smtp.acme.example",
          port: 587,
          security: "starttls",
          username: "alerts",
          from: "alerts@acme.example",
          passwordSet: true,
        },
        managedOverridden: false,
        updatedAt: createdAt,
      } satisfies EmailStatus;
    case "admin/authentication":
      return { managedSecretsAvailable: true, providers: [] };
    case "admin/registration":
      return { open: false, emailEnabled: true, mailConfigured: true, updatedAt: createdAt };
    case "admin/configuration":
      return {
        settings: ["rawDays", "aggregateDays", "sourceMapDays", "replayDays"].map((key, i) => ({
          namespace: "retention",
          key,
          effectiveValue: [30, 90, 0, 14][i],
          source: "instance",
          locked: false,
          version: 1,
          updatedAt: createdAt,
        })),
      };
    case "admin/maintenance-jobs":
      return { jobs: [] };
    case "admin/audit-logs":
      return {
        entries: [
          {
            id: 1,
            actorEmail: user.email,
            requestId: uuid(76),
            action: "update",
            resourceType: "email",
            resourcePath: "/admin/email",
            configSource: "managed",
            changeSummary: { host: "smtp.acme.example" },
            createdAt,
          },
        ],
      };
  }
}
