---
title: Helm values reference
description: Generated source-of-truth values for the OpenRUM Helm chart.
appliesTo: Alpha
---

<!-- GENERATED: scripts/docs/generate-reference.mjs -->

Generated verbatim from `deploy/helm/openrum/values.yaml`; do not edit by hand.

Use a separate values file for your environment and keep credentials in the configured existing Kubernetes Secret.

```yaml
imagePullSecrets: []
nameOverride: ""
fullnameOverride: ""

image:
  repository: ghcr.io/open-rum/openrum
  tag: "{versions.openrum}"
  pullPolicy: IfNotPresent

# Each service also accepts optional `affinity` (replaces the global affinity for that
# service) and `topologySpreadConstraints` (replaces the default spread below).
services:
  api:
    {
      replicas: 2,
      port: 8080,
      readyPath: /health/ready,
      livePath: /health/live,
      command: ["/app/api"],
      resources:
        {
          requests: { cpu: 200m, memory: 256Mi, ephemeral-storage: 64Mi },
          limits: { memory: 512Mi, ephemeral-storage: 256Mi },
        },
    }
  ingest:
    {
      replicas: 3,
      port: 8081,
      readyPath: /health/ready,
      livePath: /health/live,
      command: ["/app/ingest"],
      resources:
        {
          requests: { cpu: 500m, memory: 512Mi, ephemeral-storage: 64Mi },
          limits: { memory: 1Gi, ephemeral-storage: 256Mi },
        },
    }
  consumer:
    {
      replicas: 2,
      port: 8082,
      readyPath: /health/ready,
      livePath: /health/live,
      command: ["/app/consumer"],
      resources:
        {
          requests: { cpu: 500m, memory: 512Mi, ephemeral-storage: 64Mi },
          limits: { memory: 1Gi, ephemeral-storage: 256Mi },
        },
    }
  worker:
    {
      replicas: 1,
      port: 8083,
      readyPath: /health/ready,
      livePath: /health/live,
      command: ["/app/worker"],
      resources:
        {
          requests: { cpu: 200m, memory: 256Mi, ephemeral-storage: 64Mi },
          limits: { memory: 512Mi, ephemeral-storage: 256Mi },
        },
    }
  web:
    {
      replicas: 2,
      port: 8080,
      readyPath: /,
      livePath: /,
      command: ["/app/web"],
      resources:
        {
          requests: { cpu: 100m, memory: 128Mi, ephemeral-storage: 64Mi },
          limits: { memory: 256Mi, ephemeral-storage: 256Mi },
        },
    }

config:
  appEnv: production
  # Leave empty to derive https://<ingress.host> automatically when ingress.enabled is true.
  # Set explicitly when using a non-Ingress gateway or a different external origin.
  publicBaseURL: ""
  clickhouse:
    # "auto" (default), "standalone", "replicated", or "shared" (ClickHouse Cloud).
    # "auto" preserves existing *_local tables as replicated on upgrades.
    topology: auto
    # Cluster name used in ON CLUSTER clauses when topology is "replicated" (or detected by "auto").
    cluster: openrum_cluster
  kafkaBrokers: kafka.example.svc:9092
  kafkaEventTopic: rum-events-v1
  # Must match the broker topic retention used to calculate remaining drain time.
  kafkaRetentionDuration: 168h
  # Asks GitHub Releases for a newer Product version. Disable on air-gapped networks.
  updateCheckEnabled: true
  # Serves the remote MCP endpoint at /mcp for personal access tokens.
  mcpEnabled: true
  # Per-token POST /mcp rate limit in requests per minute (0 disables).
  mcpRateLimitPerMinute: 60
  # Per-token POST /mcp maximum simultaneous in-flight requests (0 disables).
  mcpMaxConcurrency: 4
  # Optional documentation base URL shown in the Console. Leave empty to read the repository homepage.
  docsURL: ""
  storagePressure:
    # Disable only when a managed ClickHouse provider does not expose system.disks.
    guardEnabled: true
    warningFreeRatio: "0.15"
    criticalFreeRatio: "0.10"
    hardStopFreeRatio: "0.05"
    recoveryFreeRatio: "0.10"
    emergencySampleRate: "0.10"
    pollInterval: 30s
  # Comma-separated CIDRs or addresses of the proxies that terminate inbound
  # traffic. Leaving this empty keeps the ingest rate limit keyed on the socket
  # peer, which behind an ingress means every caller shares one limit. Declaring
  # the edge lets the limit apply per caller instead. Never widen it beyond the
  # proxies you run: whoever matches can choose the identity they are limited on.
  ingestTrustedProxies: ""
  # Country attribution. The header is only believed on requests arriving from
  # geoTrustedProxies, and setting the header without that list fails startup.
  geoCountryHeader: ""
  geoTrustedProxies: ""
  # Built-in DB-IP Lite country database, used when no trusted header supplies
  # a country. Shipped in the image; nothing is downloaded.
  geoIpDatabaseEnabled: true
  objectStorage:
    # Optional: "oss" for Alibaba OSS native API or "s3" for Amazon S3 and compatible providers.
    provider: ""
    endpoint: ""
    bucket: ""
    region: ""
    forcePathStyle: ""
    endpointAllowlist: ""
  # Outgoing mail (SMTP) for invitations, password resets and email sign-up verification.
  # Leave host empty to configure the server in the Console instead; setting it here makes
  # the Console show it read-only. The password never goes in values: put SMTP_PASSWORD in
  # the runtime Secret.
  smtp:
    host: ""
    # Empty uses the default for the security mode: 587, 465 or 25.
    port: ""
    # "starttls" (default), "tls" for implicit TLS, or "none" for a trusted relay without credentials.
    security: ""
    username: ""
    # Sender address, for example no-reply@example.com or "OpenRUM <no-reply@example.com>".
    from: ""
  # Optional deployment-managed authentication and open registration.
  # Leave fields empty to manage authentication in the Console instead. Any provider or
  # signup setting configured here locks that item read-only in the Console.
  # Secrets (client secrets, LDAP bind password, and OPENRUM_AUTH_OIDC_PROVIDERS JSON)
  # never go in values: put them in the runtime Secret referenced by existingSecret.
  auth:
    # "true" or "false" to lock open registration from the deployment; empty lets the Console manage it.
    allowSignup: ""
    google:
      clientId: ""
      label: ""
    github:
      clientId: ""
      label: ""
    ldap:
      url: ""
      baseDn: ""
      bindDn: ""
      label: ""
      userFilter: ""
      idAttribute: ""
      emailAttribute: ""
      nameAttribute: ""
      caCert: ""
    oidc:
      id: ""
      label: ""
      issuerUrl: ""
      clientId: ""
    feishu:
      appId: ""
      # "feishu" (China, default) or "lark" (International).
      region: ""
      label: ""
    dingtalk:
      clientId: ""
      label: ""
    wecom:
      corpId: ""
      agentId: ""
      label: ""
  managedSecrets:
    # Leave null to auto-enable Console-managed credentials whenever OPENRUM_MASTER_KEY
    # is present in existingSecret. Set false to force-disable, or true to require the key.
    enabled: null
    masterKeyID: v1
  existingSecret: openrum-runtime
  secretKeys:
    postgresDSN: POSTGRES_DSN
    clickhouseDSN: CLICKHOUSE_DSN
    ossAccessKeyID: OSS_ACCESS_KEY_ID
    ossAccessKeySecret: OSS_ACCESS_KEY_SECRET
    awsAccessKeyID: AWS_ACCESS_KEY_ID
    awsSecretAccessKey: AWS_SECRET_ACCESS_KEY
    awsSessionToken: AWS_SESSION_TOKEN
    smtpPassword: SMTP_PASSWORD
    authGoogleClientSecret: OPENRUM_AUTH_GOOGLE_CLIENT_SECRET
    authGitHubClientSecret: OPENRUM_AUTH_GITHUB_CLIENT_SECRET
    authLDAPBindPassword: OPENRUM_AUTH_LDAP_BIND_PASSWORD
    authOIDCClientSecret: OPENRUM_AUTH_OIDC_CLIENT_SECRET
    authOIDCProviders: OPENRUM_AUTH_OIDC_PROVIDERS
    authFeishuAppSecret: OPENRUM_AUTH_FEISHU_APP_SECRET
    authDingTalkClientSecret: OPENRUM_AUTH_DINGTALK_CLIENT_SECRET
    authWeComCorpSecret: OPENRUM_AUTH_WECOM_CORP_SECRET
    managedSecretsMasterKey: OPENRUM_MASTER_KEY

# Redis holds rate-limit counters, login throttling, dashboard caches and short-lived
# connection state. None of it is a source of truth, but API and Ingest report not
# ready while Redis is unreachable.
redis:
  # "bundled" runs one Redis instance inside this release and points OpenRUM at it.
  # It is the quickest start, but a Redis restart briefly takes API and Ingest out of
  # service. "external" uses a Redis you run (for example a managed instance with
  # automatic failover behind one address) and is recommended for high availability.
  mode: bundled
  external:
    # host:port of your Redis. Required when mode is "external". OpenRUM connects
    # without a password or TLS today, so keep it on a private network.
    address: ""
  bundled:
    image:
      repository: redis
      tag: "7.2.16-alpine"
      pullPolicy: IfNotPresent
    # Cap Redis below the memory limit and evict least-recently-used keys when full,
    # matching the Compose topology.
    maxMemory: 192mb
    resources:
      requests: { cpu: 50m, memory: 64Mi }
      limits: { memory: 256Mi }
    # Redis data is disposable, so it lives in memory by default and a restart starts
    # empty. Enable a PersistentVolumeClaim to keep it across restarts.
    persistence:
      enabled: false
      size: 1Gi
      storageClassName: ""
    # Only pods of this release may connect. Takes effect when the cluster's network
    # plugin enforces NetworkPolicy.
    networkPolicy:
      enabled: true

ingress:
  enabled: true
  className: nginx
  # Source Maps reach storage through the API in 8 MiB parts; ingress-nginx accepts only
  # 1 MiB request bodies by default. Other controllers need their own equivalent.
  annotations:
    nginx.ingress.kubernetes.io/proxy-body-size: 16m
  host: rum.example.com
  tls: []

autoscaling:
  enabled: true
  targets:
    api: { minReplicas: 2, maxReplicas: 8, cpu: 70 }
    ingest: { minReplicas: 3, maxReplicas: 20, cpu: 65 }
    web: { minReplicas: 2, maxReplicas: 6, cpu: 70 }

# Rendered for services that always run more than one replica (the HPA floor when
# autoscaled). maxUnavailable keeps working as the HPA scales; set minAvailable to use
# it instead.
pdb:
  enabled: true
  maxUnavailable: 1
  minAvailable: null

# Spreads every service that can run more than one replica across nodes and zones.
# ScheduleAnyway prefers an even spread but still schedules when the cluster cannot
# provide one, such as a single-zone cluster. Override per service with
# services.<name>.topologySpreadConstraints.
topologySpread:
  enabled: true
  maxSkew: 1
  whenUnsatisfiable: ScheduleAnyway
  topologyKeys:
    - kubernetes.io/hostname
    - topology.kubernetes.io/zone

serviceMonitor:
  enabled: false
  interval: 30s
  labels: {}

prometheusRules:
  enabled: false
  labels: {}

migration:
  enabled: true
  image:
    # Empty values inherit the application image repository and tag.
    repository: ""
    tag: ""
    pullPolicy: IfNotPresent
  command: ["/app/migrate", "up", "all"]
  backoffLimit: 2
  activeDeadlineSeconds: 600
  resources:
    requests: { cpu: 50m, memory: 64Mi }
    limits: { memory: 256Mi }

kafkaInit:
  # Optional pre-install hook that idempotently creates the Kafka event and DLQ topics.
  # Enable when your Kafka cluster is reachable without custom client auth properties.
  enabled: false
  image:
    repository: apache/kafka
    tag: "4.1.1"
    pullPolicy: IfNotPresent
  partitions: 12
  replicationFactor: 3
  minInsyncReplicas: 2
  # Keep in step with config.kafkaRetentionDuration (604800000 ms = 168h).
  retentionMs: "604800000"
  backoffLimit: 3
  activeDeadlineSeconds: 300
  resources:
    requests: { cpu: 100m, memory: 256Mi }
    limits: { memory: 512Mi }
  # appuser in the apache/kafka image. A numeric user lets clusters that enforce
  # runAsNonRoot admit the Pod. The Kafka CLI writes logs under /opt/kafka, so the
  # root filesystem stays writable.
  podSecurityContext:
    runAsNonRoot: true
    runAsUser: 1000
    runAsGroup: 1000
    seccompProfile: { type: RuntimeDefault }

smokeTest:
  image: busybox:1.37

termination:
  gracePeriodSeconds: 30
  # Keep the process alive briefly while kube-proxy removes the terminating endpoint.
  preStopCommand: ["/bin/sh", "-c", "sleep 5"]

podAnnotations: {}
nodeSelector: {}
tolerations: []
affinity: {}
```
