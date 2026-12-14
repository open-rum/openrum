---
title: Kubernetes and Helm reference
description: Chart resource, routing, scaling, security and upgrade reference for a production Kubernetes deployment.
appliesTo: Alpha
---

The chart, published as `oci://ghcr.io/open-rum/charts/openrum` with its source in `deploy/helm/openrum`, deploys the five OpenRUM workloads — `api`, `ingest`, `consumer`, `worker` and `web` — with rolling updates, health probes, autoscaling and a schema migration hook. For a new Kubernetes Instance, follow the three-step [distributed deployment](/docs/getting-started/production-deployment/) guide, which is the only place the install procedure is written down. This page is the Chart reference for configuration, security and operation details.

By default it also runs a single Redis instance for the release ([Redis: bundled or external](#redis-bundled-or-external)). It does **not** provision PostgreSQL, ClickHouse or Kafka, issue TLS certificates or create the Secret it reads. Those are prerequisites. Missing the Secret or the two databases fails the install outright; Kafka topics (`rum-events-v1` and `rum-events-v1.dlq`) must either be created beforehand or enabled via the optional `kafkaInit.enabled: true` `pre-install` hook, because a missing topic installs cleanly and then drops events at runtime.

## Requirements

The [deployment preparation](/docs/getting-started/production-deployment/) page has the full requirements table. The points that explain this chart's behaviour:

- **PostgreSQL, ClickHouse and Kafka are yours to provide.** The Compose bundle includes these services for single-node deployment. Use managed or HA services, and decide whether Redis is bundled or your own. Size them with [Capacity planning](/docs/self-hosting/capacity/) before you take production traffic. See [External dependencies](/docs/self-hosting/dependencies/) for what each one holds.
- **Ensure the Kafka topics exist.** Both the producer and the consumer set `AllowAutoTopicCreation: false`, so a missing topic is a runtime failure rather than a self-healing condition. Create `rum-events-v1` and `rum-events-v1.dlq` yourself, or enable the optional `kafkaInit.enabled: true` `pre-install` hook when your brokers accept in-cluster topic creation without custom client authentication. Ingest only reports durable acceptance after `acks=all`.
- **Decide on a hostname and a TLS certificate.** `config.appEnv: production` makes every service reject a non-HTTPS `PUBLIC_BASE_URL` at startup, and `ingress.tls` is empty by default; see [Routing and TLS](#routing-and-tls).
- **Use Kubernetes 1.28 or later.** The chart declares `kubeVersion: ">=1.28.0-0"` and uses `autoscaling/v2` and `policy/v1`, so older clusters are not supported.

## Chart and image

The chart is public at `oci://ghcr.io/open-rum/charts/openrum`, and its default image is the matching `ghcr.io/open-rum/openrum` tag (`{versions.openrum}` for chart `{versions.openrum}`), built for `linux/amd64` and `linux/arm64`. A default install needs no source checkout and no registry credentials. Always pin `--version`.

To use an internal mirror, add `image.repository: registry.example.com/openrum` and `image.tag: "{versions.openrum}"` to your values file, using the exact image version paired with the chart. For a private registry, create an image-pull Secret in the same namespace and add `imagePullSecrets: [{ name: your-registry-secret }]`. The chart passes it to the application Deployments, the pre-install migration Job, and the Helm test Pod. If the cluster cannot pull the default `busybox:1.37` test image, also override `smokeTest.image`.

To run modified source, build your own image from the repository root, push it and override `image.repository` and `image.tag` in your values file; do not edit the chart. See [Install services](/docs/getting-started/production-deployment/install/).

## Runtime Secret

The chart never creates this Secret; it only references the name in `config.existingSecret` (default `openrum-runtime`). **Create it before `helm install`**, because the migration Job runs as a `pre-install` hook and reads the two DSNs from it. A missing Secret fails the release before any workload is scheduled. The commands are in [Install services](/docs/getting-started/production-deployment/install/); a secret manager such as External Secrets or Sealed Secrets can create it instead, because the chart only needs the name.

Only `POSTGRES_DSN` and `CLICKHOUSE_DSN` are mandatory. Every other key is mounted with `optional: true`, so it can be absent.

| Secret key | Required | Purpose |
| --- | --- | --- |
| `POSTGRES_DSN` | Yes | Control-plane database |
| `CLICKHOUSE_DSN` | Yes | Event storage |
| `OPENRUM_MASTER_KEY` | Optional (enables Console-managed credentials) | Encrypts Console-managed credentials for external authentication providers (OAuth, OIDC, LDAP), SMTP email, object storage, and notification channels |
| `OPENRUM_AUTH_*` (`GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_SECRET`, `FEISHU_APP_SECRET`, `DINGTALK_CLIENT_SECRET`, `WECOM_CORP_SECRET`, `OIDC_CLIENT_SECRET`, `OIDC_PROVIDERS`, `LDAP_BIND_PASSWORD`) | Only with deployment-managed external login (`config.auth.*`) | Client secrets, multi-OIDC JSON, or LDAP bind password; see [Helm configuration](/docs/self-hosting/helm-configuration/#authentication-and-open-registration-optional) |
| `SMTP_PASSWORD` | Only with deployment SMTP (`config.smtp.host` + `username`) | Password or app-specific password for outbound SMTP mail |
| `OSS_ACCESS_KEY_ID`, `OSS_ACCESS_KEY_SECRET` | Only for Alibaba OSS | Source Map Artifact and avatar storage |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | Only for S3-compatible storage | Source Map Artifact and avatar storage |

Key names are configurable under `config.secretKeys` if your secret manager imposes its own naming.

`OPENRUM_MASTER_KEY` must be base64 for **exactly 32 bytes**; anything else is rejected at startup rather than ignored. Whenever `OPENRUM_MASTER_KEY` is present in the Secret, Console-managed credentials are enabled automatically unless `config.managedSecrets.enabled` is explicitly set to `false`. Without a master key, saving Console-managed credentials returns `503 MANAGED_SECRETS_REQUIRED` (or `409 MANAGED_SECRETS_DISABLED`).

## Values

Keep your environment in its own values file rather than editing the chart. For copy-ready `values.production.yaml` and runtime Secret snippets by scenario — authentication and open registration, SMTP, object storage, Ingress/TLS, and high availability — see [Helm configuration](/docs/self-hosting/helm-configuration/). For the complete verbatim chart defaults, see the [Helm values reference](/docs/reference/helm-values/).

`config.publicBaseURL` can be left empty when `ingress.enabled` is `true` and `ingress.host` is set — the chart automatically derives `https://<ingress.host>`. Set `config.publicBaseURL` explicitly when `ingress.enabled` is `false` or when browsers visit a different external origin. Under `appEnv: production` it must be an absolute HTTPS URL.

ClickHouse topology is controlled by `config.clickhouse.topology` (`auto`, `standalone`, `replicated`, or `shared`) and `config.clickhouse.cluster` (default `openrum_cluster`). Both values are forwarded to the application ConfigMap and the `pre-install,pre-upgrade` migration Job. For ClickHouse Cloud, set `config.clickhouse.topology: shared` (or keep `auto`) and `config.storagePressure.guardEnabled: false` if `system.disks` is restricted; see [ClickHouse topologies](/docs/self-hosting/dependencies/#topologies-and-managed-clickhouse).

The ConfigMap also sets `INGEST_BASE_URL` to the in-cluster `ingest` Service (`http://<release>-openrum-ingest/ingest`) so `api` relays synthetic Console test events over HTTP without requiring direct Kafka access or a Kafka readiness probe.

Object storage is optional, but it is all-or-nothing: if you set any of `endpoint`, `bucket` or `region` while leaving `provider` empty, every pod exits with `OBJECT_STORAGE_PROVIDER is required when object storage fields are configured`. Set `provider` to `oss` or `s3`, or leave the whole block empty. See [Configure object storage](/docs/self-hosting/object-storage-setup/).

The full annotated list is the [Helm values reference](/docs/reference/helm-values/), generated from `values.yaml`.

### Redis: bundled or external

`redis.mode` selects where Redis comes from. OpenRUM keeps rate-limit counters, login throttling, dashboard caches and connection progress there. None of it is a source of truth, but API and Ingest report not ready while Redis is unreachable, so its availability is theirs.

| Mode | What the chart does | Use it when |
| --- | --- | --- |
| `bundled` (default) | Runs one Redis (`redis:7.2.16-alpine`) as a StatefulSet with a Service named `<release>-openrum-redis`, and points `REDIS_ADDR` at it | Evaluation, small Instances, or a first install |
| `external` | Creates no Redis and uses `redis.external.address` (`host:port`) | Production that needs high availability: use a managed Redis with automatic failover behind one address |

The bundled Redis has these defaults:

- `--maxmemory 192mb` under a 256 MiB limit, evicting least-recently-used keys, like the Compose topology.
- Data in memory only, so a restart starts empty. `redis.bundled.persistence.enabled: true` adds a PersistentVolumeClaim with append-only persistence. The claim template cannot change on an existing StatefulSet, so switching persistence later means `kubectl delete statefulset <release>-openrum-redis` before the upgrade; the data is disposable.
- A NetworkPolicy that admits only this release's pods. It takes effect only if your network plugin enforces NetworkPolicy.
- For a private registry, mirror the image and set `redis.bundled.image.repository`.

A bundled Redis restart takes API and Ingest out of service for a few seconds. For zero-downtime maintenance, use `external`. OpenRUM connects without a password or TLS and supports neither Sentinel nor Cluster mode today, so an external Redis must be reachable at one private address.

`config.redisAddress` from earlier chart versions has been removed. A values file that still sets it fails to render with a message pointing to `redis.external.address`.

## Install and migrations

The install command is in [Install services](/docs/getting-started/production-deployment/install/). What it does on your cluster:

The `pre-install,pre-upgrade` hook runs `/app/migrate up all` — PostgreSQL migrations, then ClickHouse — at hook weight `-5`, so the schema is in place before any workload starts. It retries twice (`migration.backoffLimit`) inside a 600-second Job deadline, but the binary imposes its own two-minute context timeout, so a genuinely long migration fails on that limit first.

The migrator takes a PostgreSQL advisory lock for the duration, so two releases applied at once serialise instead of racing.

The Job's `hook-delete-policy` is `before-hook-creation,hook-succeeded`, so the two outcomes look different:

- **Success:** Helm deletes the Job and its Pod as soon as it completes. Finding no migration Job after a good install or upgrade is expected. Confirm the schema version with the query in [How migrations run](/docs/self-hosting/upgrades/#how-migrations-run) instead.
- **Failure:** the release fails and the Job is kept until the next install or upgrade replaces it, so you can read it:

```sh
kubectl -n openrum get jobs -l app.kubernetes.io/component=migration
kubectl -n openrum logs -l app.kubernetes.io/component=migration --tail=-1
```

The migration Job and the `helm test` Pod use the global `nodeSelector`, `tolerations` and `affinity`, so they run on the same nodes as the application. The migration Job's requests and limits are `migration.resources`.

## Verify the rollout

`helm test` runs a smoke-test pod that requests the liveness endpoint of `api`, `ingest` and `web` through their Services, which confirms in-cluster routing rather than just pod readiness.

Each Go service (`api`, `ingest`, `consumer`, `worker`) exposes `/health/ready`, `/health/live` and `/metrics`, and the chart probes them at `/health/ready` and `/health/live`. The `web` container's nginx also answers `/health/ready`, `/health/live` and a `/metrics` stub, while the chart configures `web`'s readiness, liveness and startup probes against `/` by default (`services.web.readyPath` / `livePath`). Readiness is polled every 2 seconds, liveness every 20, and a startup probe allows 30 failures at 2-second intervals — about a minute for a cold start before the kubelet gives up.

## The first administrator

Open `https://<your-domain>/setup` immediately after installation and follow [First use and maintenance](/docs/getting-started/production-deployment/first-run/).

`POST /api/v1/setup/bootstrap` is only open while the `users` table is empty and serialises concurrent requests with a PostgreSQL advisory lock. As soon as the first administrator is created, the setup window closes permanently and any further bootstrap attempt returns `409 ALREADY_INITIALIZED`.

Submitting `/setup` opens the four-step **optional setup wizard** (`/setup/optional`) covering SMTP email, object storage, authentication & access (open registration plus Google, GitHub, Feishu / Lark, DingTalk, WeCom, multiple OIDC, and LDAP providers), and default data retention (`14`d raw / `90`d aggregate / `0` Source Map). Note the split between Helm and the Console:

- **Console-only (no Helm values):** unlocked instance default retention adjustments (plus per-Project raw retention overrides).
- **Console or Helm (`values.yaml` + Secret wins and locks read-only):** outbound SMTP (`config.smtp`), object storage (`config.objectStorage`), open registration (`config.auth.allowSignup`), and external login providers (`config.auth.*` + runtime Secret keys).
- **Prerequisite for Console-managed credentials:** include a 32-byte Base64 `OPENRUM_MASTER_KEY` in `openrum-runtime` so the wizard can encrypt and store SMTP, object-storage, and OAuth/OIDC/LDAP secrets. See [Configuration reference](/docs/reference/configuration/).

## What the chart creates

| Resource | Notes |
| --- | --- |
| 5 Deployments | `maxUnavailable: 0`, `maxSurge: 1`, `minReadySeconds: 5` |
| 5 Services | Port `80` forwarding to each container's port |
| Redis StatefulSet, Service and NetworkPolicy | Only with `redis.mode: bundled` |
| 1 ConfigMap | Non-secret environment; its checksum is a pod annotation |
| 1 Ingress | Single host, five path rules |
| 3 HorizontalPodAutoscaler resources | `api`, `ingest`, `web` only |
| PodDisruptionBudgets | Only for services that always run more than one replica (the HPA's `minReplicas` when autoscaled) |
| Migration Job | Per release revision, as an install/upgrade hook |
| Kafka topic-init Job | Optional (`kafkaInit.enabled: true`), as a `pre-install` hook at weight `-10` |
| ServiceMonitor, PrometheusRule | Both disabled by default |

Because the ConfigMap checksum is annotated onto every pod template, changing a value under `config` rolls the pods automatically. Changing the referenced Secret does **not** — Kubernetes has no equivalent trigger, so rotate credentials with an explicit `kubectl rollout restart`.

## Routing and TLS

The Ingress publishes one host with five path rules, in this order of specificity:

| Path | Match | Service |
| --- | --- | --- |
| `/api` | Prefix | `api` |
| `/mcp` | Exact | `api` (remote MCP endpoint, served when `config.mcpEnabled` is `true`) |
| `/sdk` | Prefix | `api` (versioned Browser SDK script, `<script>`-tag installs only) |
| `/ingest` | Prefix | `ingest` |
| `/` | Prefix | `web` (Console) |

`/mcp` is an exact match: `/mcp/` with a trailing slash, or any path below it, falls through to `/` and reaches the Console instead of the API. Configure AI tools with `https://<host>/mcp`.

The SDK sends events to `https://<host>/ingest`. Prefer bundling `@openrum/browser` with npm. For `<script>` installs, download the matching version from `/sdk/browser/<version>/openrum.min.js` on `api` and host it on your CDN or object storage so pages can still load the script during OpenRUM maintenance. Alternatively, cache `/sdk/*` at the CDN edge. If a CDN or proxy sits in front of Ingress, see [Existing reverse proxy](/docs/self-hosting/reverse-proxy/).

**TLS is not configured by default.** `ingress.tls` is an empty list, and the chart neither requests nor references a certificate. Terminate TLS at the ingress by populating `ingress.tls` with a Secret you manage, and add issuer annotations under `ingress.annotations` if you use an automated certificate controller. Leaving this empty while `appEnv` is `production` produces an Instance that advertises an HTTPS base URL over a plaintext listener.

## Scaling

Autoscaling is enabled by default for `api` (2–8), `ingest` (3–20) and `web` (2–6), all on 70% CPU except ingest at 65%, scaling up after 30 seconds and down after 300.

The HPAs read CPU from the resource metrics API, so the cluster needs [Metrics Server](https://github.com/kubernetes-sigs/metrics-server) or another provider of `metrics.k8s.io`. Most managed clusters ship one; check with `kubectl top pods -n openrum`. Without it the HPAs report `<unknown>` targets and never scale, and the services stay at whatever replica count they have.

`consumer` and `worker` are deliberately not autoscaled. Consumer throughput is bounded by Kafka partitions and ClickHouse insert pressure, so scale it against measured lag rather than CPU — see [Kafka](/docs/self-hosting/dependencies/#kafka).

`worker` ships one replica because its eight background job loops scale differently. Alert evaluation is leader-elected with `pg_try_advisory_lock`, so only one replica evaluates alert rules at a time and the rest idle on that loop. Queue-backed loops (Source Map mapping, late-upload remapping, expired upload cleanup, retention cleanup, emergency cleanup, project deletion and data purge) coordinate through PostgreSQL and ClickHouse, so adding workers buys job throughput and failover, not faster alert evaluation.

How the HPA, replica counts and disruption budgets fit together:

- When a service is autoscaled, its Deployment leaves the replica count to the HPA: `services.<name>.replicas` is ignored, and `helm upgrade` keeps the count the HPA has reached instead of resetting it. On a fresh install, or with `helm template` and GitOps tools, the field is left out and the HPA scales the Deployment to `minReplicas`.
- PodDisruptionBudgets default to `maxUnavailable: 1`, so a node drain evicts one Pod of a service at a time whatever the HPA has scaled it to. Set `pdb.minAvailable` to use a minimum instead; it takes precedence over `maxUnavailable`. A budget is rendered only when a service always runs more than one Pod, judged by the HPA's `minReplicas` for autoscaled services, because a budget on a single Pod would block drains.

### High availability

Replicas only survive a failure if they are not on the same node. By default every service that can run more than one Pod gets two `topologySpreadConstraints`, one on `kubernetes.io/hostname` and one on `topology.kubernetes.io/zone`, each matching that service's `app.kubernetes.io/component` label with `maxSkew: 1` and `whenUnsatisfiable: ScheduleAnyway`. The scheduler prefers an even spread across nodes and zones but still places Pods on a single-node or single-zone cluster. Tune it under `topologySpread`, or replace it for one service:

```yaml title="values.production.yaml"
services:
  ingest:
    # Replaces the default spread for ingest only.
    topologySpreadConstraints:
      - maxSkew: 1
        topologyKey: topology.kubernetes.io/zone
        whenUnsatisfiable: DoNotSchedule
        labelSelector:
          matchLabels:
            app.kubernetes.io/instance: openrum
            app.kubernetes.io/component: ingest
    # Replaces the global affinity for ingest only; {} drops it.
    affinity: {}
```

The rest of a highly available setup is outside the chart:

- **Redis must be external.** The bundled Redis is one Pod, and API and Ingest report not ready while it restarts. Use `redis.mode: external` with a managed Redis that fails over behind one address; see [Redis: bundled or external](#redis-bundled-or-external).
- **PostgreSQL, ClickHouse and Kafka** need their own replication; see [External dependencies](/docs/self-hosting/dependencies/).
- **Keep Kafka retention in step.** `kafkaInit.retentionMs` sets the topics' `retention.ms` when the hook creates them, and `config.kafkaRetentionDuration` tells OpenRUM how long the broker keeps events, which it uses to estimate the remaining drain time. The defaults agree (`604800000` ms and `168h`); change both together. For topics you created yourself, set `config.kafkaRetentionDuration` to their actual retention.

## Security defaults

Every Pod the chart creates sets `runAsNonRoot` with a numeric user, drops all capabilities, sets `allowPrivilegeEscalation: false` and uses the `RuntimeDefault` seccomp profile. The details differ by workload:

| Workload | User | Root filesystem | Writable paths |
| --- | --- | --- | --- |
| `api`, `ingest`, `consumer`, `worker`, `web` | `65532`, `fsGroup: 65532` | Read only | A 128 MiB `emptyDir` at `/tmp`, also used by the Console's nginx |
| Migration Job | `65532` | Read only | None |
| `helm test` Pod | `65532` | Read only | None |
| Bundled Redis | `999` (the image's `redis` user), `fsGroup: 999` | Read only | `/data` |
| Kafka topic-init Job | `1000` (the `apache/kafka` image's `appuser`) | Writable, because the Kafka CLI writes logs under `/opt/kafka` | Image paths |

The topic-init Pod's security context is `kafkaInit.podSecurityContext`; change its user when you point `kafkaInit.image` at an image with a different one.

Because the application root filesystem is read only, a custom image that expects to write outside `/tmp` will crash-loop. Review the [Threat model](/docs/self-hosting/security/threat-model/) and [Privacy](/docs/self-hosting/security/privacy/) before opening ingest to the internet.

### Declare your edge, or the per-IP limit becomes one shared limit

This is the pre-authentication layer of the two-part protection described in [Rate limits](/docs/product/rate-limits/#two-protection-layers).

Ingest rate limits on the socket peer by default, because a forwarding header is written by the caller: believing one unconditionally would let anybody mint unlimited identities and walk past the limiter entirely. Behind an Ingress that peer is the gateway, so all callers collapse onto a single 1000 req/s bucket. Legitimate aggregate traffic above that threshold is then rejected at random, and the symptom looks like intermittent reporting failures rather than a limit.

Set `config.ingestTrustedProxies` to the CIDRs your gateway pods run in to key the limit on the caller instead:

```yaml
config:
  ingestTrustedProxies: 10.42.0.0/16
```

`X-Forwarded-For` is then read, but only on requests whose peer is in that list, and only from the right-hand end of the chain — the part your proxy wrote. Entries a caller prepended are ignored. Keep the list to the proxies you actually run: anything that matches can choose the identity it is limited on. Do not use a cluster-wide range such as `10.0.0.0/8`, because every Pod inside it could then set its own identity.

The Ingress controller can only pass on an address it received. Behind a cloud load balancer, check what the controller sees:

- **Source NAT.** A `LoadBalancer` Service with the default `externalTrafficPolicy: Cluster` rewrites the client address to a node address, so every request looks like it came from the cluster and the limit is shared again. Set `externalTrafficPolicy: Local` on the controller's Service to keep the client address; traffic then only goes to nodes that run a controller Pod.
- **PROXY protocol.** Layer-4 load balancers that cannot keep the address can send it with the PROXY protocol instead. Enable it on both the load balancer and the controller (for ingress-nginx, `use-proxy-protocol: "true"` in its ConfigMap); enabling it on only one side breaks every connection.
- **Layer-7 load balancers** add their own `X-Forwarded-For` entry. Add their address range to `config.ingestTrustedProxies` as well, and see [Existing reverse proxy](/docs/self-hosting/reverse-proxy/).

## Limits of this chart

These are real gaps, not oversights to work around silently:

- **No arbitrary environment variables.** The ConfigMap template renders a fixed key list, so variables the binaries support but the chart does not expose — `SHUTDOWN_TIMEOUT` (default `10s`), `OPENRUM_AUTO_MIGRATE` (intentionally `false` on Kubernetes because the `pre-install,pre-upgrade` Job runs migrations), `OPENRUM_CONSUMER_WORKERS` (default `4`), `OPENRUM_CONSUMER_FLUSH_INTERVAL` (default `10ms`), the instance retention-default locks (`OPENRUM_DEFAULT_RAW_RETENTION_DAYS`, `OPENRUM_DEFAULT_AGGREGATE_RETENTION_DAYS`, `OPENRUM_DEFAULT_SOURCEMAP_RETENTION_DAYS` — adjustable in **System Settings → Data lifecycle** instead), and legacy `OSS_*` / `OPENRUM_OSS_ENDPOINT_ALLOWLIST` aliases — cannot be set through values. Setting them requires patching the ConfigMap or extending the template.
- **`services.web.port` is not really configurable.** The chart wires it to the container port and probes, but the Console's nginx configuration hard-codes `listen 8080`. Changing it leaves the pod permanently unready.
- **Only Redis can be bundled.** PostgreSQL, ClickHouse and Kafka hold data that must survive, so the chart does not run them. The bundled Redis is a single instance, not a highly available one.
- **Monitoring integration is opt-in and needs the Prometheus Operator.** `serviceMonitor` and `prometheusRules` render CRDs that must already exist in the cluster.

## Upgrades and rollback

`helm upgrade` re-runs the migration hook before the new pods roll. Migrations are forward-only in practice: `/app/migrate down` refuses any target other than `postgres`, so a `helm rollback` reverts workloads and configuration but **not** the schema. Read [Upgrades](/docs/self-hosting/upgrades/) for the supported sequence, and confirm [Backup and restore](/docs/self-hosting/backup-restore/) works before your first production upgrade.

Secret changes do not restart the application automatically. After rotating a Secret, schedule a rollout, for example `kubectl -n openrum rollout restart deployment -l app.kubernetes.io/instance=openrum`.

When something is wrong after a rollout, start from [Troubleshooting](/docs/self-hosting/troubleshooting/).
