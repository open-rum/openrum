import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseAllDocuments } from "yaml";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const chart = resolve(root, "deploy/helm/openrum");
// CI installs helm; set HELM_BIN to run it some other way (for example in Docker).
const helm = process.env.HELM_BIN || "helm";

function render(...args) {
  const output = execFileSync(helm, ["template", "rum", chart, ...args], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return parseAllDocuments(output)
    .map((document) => document.toJS())
    .filter(Boolean);
}

function find(objects, kind, name) {
  return objects.find((object) => object.kind === kind && object.metadata.name === name);
}

function podSpec(object) {
  if (object.kind === "Pod") return object.spec;
  if (["Deployment", "StatefulSet", "Job"].includes(object.kind)) return object.spec.template.spec;
  return undefined;
}

const securityCases = [
  ["defaults", []],
  ["kafkaInit enabled", ["--set", "kafkaInit.enabled=true"]],
  [
    "minimal values with kafkaInit",
    ["-f", resolve(chart, "values.minimal.yaml"), "--set", "kafkaInit.enabled=true"],
  ],
];

for (const [label, args] of securityCases) {
  test(`every Pod runs as a numeric non-root user (${label})`, () => {
    const pods = render(...args).filter(podSpec);
    assert.ok(pods.length > 0);
    for (const object of pods) {
      const spec = podSpec(object);
      for (const container of [...(spec.initContainers ?? []), ...spec.containers]) {
        const where = `${object.kind}/${object.metadata.name} container ${container.name}`;
        const context = { ...spec.securityContext, ...container.securityContext };
        assert.equal(context.runAsNonRoot, true, `${where}: runAsNonRoot`);
        assert.ok(
          Number.isInteger(context.runAsUser) && context.runAsUser > 0,
          `${where}: runAsUser must be a non-zero number, got ${context.runAsUser}`,
        );
        assert.equal(context.allowPrivilegeEscalation, false, `${where}: allowPrivilegeEscalation`);
        assert.deepEqual(context.capabilities?.drop, ["ALL"], `${where}: capabilities`);
      }
    }
  });
}

test("kafkaInit runs as the Kafka image's appuser", () => {
  const job = render("--set", "kafkaInit.enabled=true").find(
    (object) => object.kind === "Job" && object.metadata.name.startsWith("rum-openrum-kafka-init"),
  );
  assert.ok(job, "kafka-init Job is rendered");
  const context = job.spec.template.spec.securityContext;
  assert.equal(context.runAsUser, 1000);
  assert.equal(context.runAsGroup, 1000);
});

test("autoscaled Deployments leave replicas to the HPA", () => {
  const objects = render();
  for (const name of ["api", "ingest", "web"]) {
    const deployment = find(objects, "Deployment", `rum-openrum-${name}`);
    assert.ok(!("replicas" in deployment.spec), `${name} must not set replicas`);
    assert.ok(find(objects, "HorizontalPodAutoscaler", `rum-openrum-${name}`));
  }
  assert.equal(find(objects, "Deployment", "rum-openrum-consumer").spec.replicas, 2);
  assert.equal(find(objects, "Deployment", "rum-openrum-worker").spec.replicas, 1);

  const fixed = render("--set", "autoscaling.enabled=false");
  assert.equal(find(fixed, "Deployment", "rum-openrum-ingest").spec.replicas, 3);
});

test("PodDisruptionBudgets follow the HPA floor and default to maxUnavailable", () => {
  const objects = render(
    "--set",
    "autoscaling.targets.web.minReplicas=1",
    "--set",
    "services.web.replicas=4",
  );
  const api = find(objects, "PodDisruptionBudget", "rum-openrum-api");
  assert.equal(api.spec.maxUnavailable, 1);
  assert.ok(!("minAvailable" in api.spec));
  assert.ok(find(objects, "PodDisruptionBudget", "rum-openrum-consumer"));
  // The HPA may scale web down to one Pod, so a PDB would block node drains.
  assert.equal(find(objects, "PodDisruptionBudget", "rum-openrum-web"), undefined);
  assert.equal(find(objects, "PodDisruptionBudget", "rum-openrum-worker"), undefined);

  const explicit = render("--set", "pdb.minAvailable=50%");
  const ingest = find(explicit, "PodDisruptionBudget", "rum-openrum-ingest");
  assert.equal(ingest.spec.minAvailable, "50%");
  assert.ok(!("maxUnavailable" in ingest.spec));
});

test("multi-replica services spread across nodes and zones", () => {
  const objects = render();
  const spec = find(objects, "Deployment", "rum-openrum-ingest").spec.template.spec;
  assert.deepEqual(
    spec.topologySpreadConstraints.map((constraint) => [
      constraint.topologyKey,
      constraint.whenUnsatisfiable,
      constraint.labelSelector.matchLabels["app.kubernetes.io/component"],
    ]),
    [
      ["kubernetes.io/hostname", "ScheduleAnyway", "ingest"],
      ["topology.kubernetes.io/zone", "ScheduleAnyway", "ingest"],
    ],
  );
  const worker = find(objects, "Deployment", "rum-openrum-worker").spec.template.spec;
  assert.equal(worker.topologySpreadConstraints, undefined);
});

test("per-service topology and affinity overrides replace the defaults", () => {
  const objects = render(
    "--set-json",
    'services.api.topologySpreadConstraints=[{"maxSkew":2,"topologyKey":"zone","whenUnsatisfiable":"DoNotSchedule","labelSelector":{"matchLabels":{"app.kubernetes.io/component":"api"}}}]',
    "--set-json",
    'services.api.affinity={"podAntiAffinity":{}}',
    "--set-json",
    'affinity={"nodeAffinity":{}}',
  );
  const api = find(objects, "Deployment", "rum-openrum-api").spec.template.spec;
  assert.equal(api.topologySpreadConstraints.length, 1);
  assert.equal(api.topologySpreadConstraints[0].whenUnsatisfiable, "DoNotSchedule");
  assert.deepEqual(api.affinity, { podAntiAffinity: {} });
  const ingest = find(objects, "Deployment", "rum-openrum-ingest").spec.template.spec;
  assert.deepEqual(ingest.affinity, { nodeAffinity: {} });

  const cleared = render(
    "--set-json",
    "services.api.affinity={}",
    "--set-json",
    'affinity={"nodeAffinity":{}}',
  );
  assert.equal(
    find(cleared, "Deployment", "rum-openrum-api").spec.template.spec.affinity,
    undefined,
  );
});

test("hooks and bundled Redis inherit scheduling constraints", () => {
  const objects = render(
    "--set-json",
    'nodeSelector={"pool":"rum"}',
    "--set-json",
    'tolerations=[{"key":"dedicated","operator":"Exists"}]',
    "--set-json",
    'affinity={"nodeAffinity":{}}',
    "--set",
    "kafkaInit.enabled=true",
    "--set",
    "migration.resources.limits.memory=1Gi",
  );
  const scheduled = objects.filter(
    (object) =>
      ["Job", "Pod"].includes(object.kind) ||
      (object.kind === "StatefulSet" && object.metadata.name === "rum-openrum-redis"),
  );
  assert.equal(scheduled.length, 4, "migrate, kafka-init, smoke test and Redis");
  for (const object of scheduled) {
    const spec = podSpec(object);
    assert.deepEqual(spec.nodeSelector, { pool: "rum" }, object.metadata.name);
    assert.equal(spec.tolerations[0].key, "dedicated", object.metadata.name);
    assert.deepEqual(spec.affinity, { nodeAffinity: {} }, object.metadata.name);
  }
  const migrate = objects.find(
    (object) => object.kind === "Job" && object.metadata.name.startsWith("rum-openrum-migrate"),
  );
  assert.equal(migrate.spec.template.spec.containers[0].resources.limits.memory, "1Gi");
});

test("minimal values trust no proxy range by default", () => {
  const objects = render("-f", resolve(chart, "values.minimal.yaml"));
  const config = objects.find((object) => object.kind === "ConfigMap");
  assert.equal(config.data.INGEST_TRUSTED_PROXIES, "");
});

test("bundled Redis pins a patch release", () => {
  const redis = find(render(), "StatefulSet", "rum-openrum-redis");
  assert.match(redis.spec.template.spec.containers[0].image, /^redis:\d+\.\d+\.\d+-alpine$/);
});

const securityHeaders = ["X-Content-Type-Options", "Referrer-Policy", "X-Frame-Options"];

// nginx only inherits add_header from the enclosing level when a location declares
// none of its own, so every location that adds a header must repeat the security ones.
for (const file of ["deploy/images/nginx.conf", "deploy/compose/nginx.conf"]) {
  test(`${file} sends security headers from every location`, () => {
    const source = readFileSync(resolve(root, file), "utf8");
    const server = source.slice(source.indexOf("server {"));
    const serverHeaders = server.slice(0, server.indexOf("location"));
    for (const header of securityHeaders) {
      assert.match(serverHeaders, new RegExp(`add_header ${header} `), `server level ${header}`);
    }
    const locations = [...server.matchAll(/location ([^{]+)\{([^}]*)\}/g)];
    assert.ok(locations.some(([, path]) => path.trim() === "/assets/"));
    for (const [, path, body] of locations) {
      if (!/add_header/.test(body)) continue;
      for (const header of securityHeaders) {
        assert.match(
          body,
          new RegExp(`add_header ${header} .* always;`),
          `location ${path.trim()} ${header}`,
        );
      }
    }
  });
}
