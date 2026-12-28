---
title: Configuration reference
description: Every environment variable the OpenRUM services read, with its default, whether it is required and what it does.
appliesTo: Alpha
---

<!-- GENERATED: scripts/docs/generate-reference.mjs -->

Generated from `internal/config`; do not edit by hand.

These are the environment variables the OpenRUM services read. With the Helm chart you normally set them through [Helm values](/docs/reference/helm-values/) and the runtime Secret instead of by hand. Values containing credentials belong in a Secret, never in a values file you commit.

## Core

Every service reads these.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `APP_ENV` | All services | — | Runtime environment: `development`, `test`, `staging` or `production`. `production` enforces HTTPS and the object-storage endpoint allowlist. |
| `PUBLIC_BASE_URL` | All services | — | The address people use to open the Console, as an absolute URL such as `https://rum.example.com`. Must be HTTPS in production. |
| `OPENRUM_UPDATE_CHECK_ENABLED` | No | `true` | When `true`, the API asks GitHub Releases for a newer Product version (`v*`) so Instance admins can see an upgrade hint, and reads the repository homepage when `OPENRUM_DOCS_URL` is empty. The request carries only a standard `Accept` header and `User-Agent: openrum/<version>`; no Instance or user data is sent. Set `false` on air-gapped or policy-restricted networks. Offline or rate-limited checks fail silently. |
| `OPENRUM_MCP_ENABLED` | No | `true` | When `true`, the API serves the remote MCP endpoint at `/mcp`, which AI tools reach with a personal access token. Set `false` to turn the endpoint off; existing tokens then have no effect. |
| `OPENRUM_MCP_RATE_LIMIT_PER_MINUTE` | No | `60` | Maximum `POST /mcp` requests per minute allowed for each personal access token (`0`–`10000`). Set `0` to disable per-token MCP rate limiting. |
| `OPENRUM_MCP_MAX_CONCURRENCY` | No | `4` | Maximum simultaneous in-flight `POST /mcp` requests allowed for each personal access token (`0`–`128`). Set `0` to disable per-token MCP concurrency limiting. |
| `OPENRUM_DOCS_URL` | No | empty | Optional documentation base URL opened by Console docs links (for example `https://openrum.dev/docs` or a self-hosted copy). When empty and `OPENRUM_UPDATE_CHECK_ENABLED` is `true`, the API resolves it from the OpenRUM GitHub repository homepage and caches the result. |
| `OPENRUM_AUTO_MIGRATE` | No | `false` | When `true`, `openrum-server` (unified container for single-node deployment) or `api` applies idempotent PostgreSQL and ClickHouse schema migrations under the shared PostgreSQL advisory lock before serving HTTP traffic (exiting non-zero on failure). Single-node deployment enables this by default for one-command upgrades. In a distributed deployment, keep it `false` because the Helm pre-install/pre-upgrade Job handles migrations. |
| `OPENRUM_PUBLIC_DIR` | No | `/app/public` | Directory containing the built Console static assets served by the unified `/app/openrum-server` process. |

## Data stores and queue

Where each service finds PostgreSQL, ClickHouse, Kafka and Redis.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `POSTGRES_DSN` | All services | — | PostgreSQL connection string for the control plane (accounts, Projects, rules). URL-encode special characters in the password. |
| `CLICKHOUSE_DSN` | `all`, `api`, `consumer`, `worker`, and `ingest` when `OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED=true` | — | ClickHouse connection string for events, aggregates and (on `ingest` when the storage-pressure guard is enabled) disk-capacity probes, for example `clickhouse://user:password@host:9000/openrum`. |
| `CLICKHOUSE_TOPOLOGY` | No | `auto` | ClickHouse topology. Explicit standalone, replicated or shared takes priority. `auto` checks `rum_events_local` (replicated), then the existing non-Distributed `rum_events` engine (shared or standalone), then a matching cluster (replicated), then SharedMergeTree support (shared), otherwise standalone. |
| `CLICKHOUSE_CLUSTER` | No | `openrum_cluster` | Cluster name used in `ON CLUSTER` DDL and cleanup statements when `CLICKHOUSE_TOPOLOGY` resolves to `replicated`. Must be an alphanumeric/underscore identifier. |
| `KAFKA_BROKERS` | `ingest`, `consumer`, `all` | — | Comma-separated Kafka broker addresses, reachable from `ingest` and `consumer`. Not required by `api`, which relays synthetic test events to `ingest` via `INGEST_BASE_URL`. |
| `KAFKA_EVENT_TOPIC` | No | `rum-events-v1` | Topic that carries accepted events from Ingest to Consumer. |
| `OPENRUM_KAFKA_RETENTION_DURATION` | No | `168h` | The retention you configured on the Kafka event topic, at least `1h`. Used to estimate how much time Consumer has left to drain a backlog. |
| `REDIS_ADDR` | `api`, `ingest`, `consumer`, `all` | — | Redis address (`host:port`) for quotas, status and caches. Optional on `worker`, where it publishes the worker liveness heartbeat read by the Console. |

## Listening and shutdown

Where each service listens, and how long it waits when it stops.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `API_HTTP_ADDR` | No | `:8080` | Listen address of the API service. |
| `INGEST_HTTP_ADDR` | No | `:8081` | Listen address of the Ingest service. |
| `CONSUMER_HTTP_ADDR` | No | `:8082` | Listen address of the Consumer service. |
| `WORKER_HTTP_ADDR` | No | `:8083` | Listen address of the Worker service. |
| `ALL_HTTP_ADDR` | No | `:8080` | Listen address of the unified `/app/openrum-server` process (serving `/`, `/api/*`, `/sdk/*`, `/ingest/*`, `/health/*`, and `/metrics`). |
| `SHUTDOWN_TIMEOUT` | No | `10s` | How long a service waits for in-flight work when it receives a stop signal. A positive duration such as `30s`. |

## Ingest and network identity

How Ingest decides who a caller is and where a visitor is from.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `INGEST_TRUSTED_PROXIES` | No | empty | Comma-separated CIDRs or addresses of the proxies in front of Ingest. When empty, rate limits count the socket peer, so every caller behind a shared proxy counts as one. When set, `X-Forwarded-For` is read from those peers only. Never widen this to the public internet. |
| `GEO_COUNTRY_HEADER` | No | empty | Header that your edge proxy sets to the visitor's country, for example `CF-IPCountry`. When set and the request comes from `GEO_TRUSTED_PROXIES`, it takes precedence over the built-in IP database. When empty, the country comes from the built-in database. |
| `GEO_TRUSTED_PROXIES` | With `GEO_COUNTRY_HEADER` | empty | Comma-separated CIDRs or addresses whose country header is trusted. Never widen this to the public internet. |
| `GEO_IP_DATABASE_ENABLED` | No | `true` | When `true`, Ingest looks the visitor's country up in the DB-IP Lite Country database built into the image, using the client address resolved with `INGEST_TRUSTED_PROXIES`. A trusted `GEO_COUNTRY_HEADER` still wins. Nothing is downloaded at runtime. Set `false` to store `ZZ` unless a trusted header supplies a country. |
| `GEO_IP_CITY_DATABASE_PATH` | No | empty | Optional path to a MaxMind MMDB City database (such as GeoLite2-City or DB-IP City Lite) mounted into Ingest. When set, Ingest resolves visitor city, latitude, and longitude for the Realtime map. When empty, Realtime places visitors using country-level regional coordinates without downloading anything. |
| `INGEST_BASE_URL` | No | `PUBLIC_BASE_URL` + `/ingest` | Internal Ingest base URL used by `api` to relay synthetic Console test events (without connecting to Kafka directly) and by the development data generator. Set to the private Ingest Service URL (for example `http://ingest:8081/ingest`). |

## Consumer

Throughput of the service that writes events to ClickHouse.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `OPENRUM_CONSUMER_WORKERS` | No | `4` | Number of parallel writers per Consumer process, from 1 to 64. |
| `OPENRUM_CONSUMER_FLUSH_INTERVAL` | No | `10ms` | How often a writer flushes a partial batch to ClickHouse, from `1ms` to `1s`. |
| `OPENRUM_CONSUMER_MAX_BATCH_ROWS` | No | `10000` | Most rows the shared writer sends to ClickHouse in one insert, from 100 to 100000. |
| `OPENRUM_CONSUMER_WORKER_BATCH_ROWS` | No | `500` | Rows a writer gathers from several Kafka messages before handing them over, from 1 to `OPENRUM_CONSUMER_MAX_BATCH_ROWS`. |
| `OPENRUM_CONSUMER_WORKER_LINGER` | No | `100ms` | How long a writer keeps gathering messages after the first one, from `0s` (one message at a time) to `1s`. |
| `OPENRUM_CONSUMER_PARALLEL_VIEWS` | No | `true` | Run ClickHouse materialized views of an insert in parallel. Set `false` if Console query latency suffers during heavy ingest. |

## Default retention

Instance defaults for how long data is kept. An Administrator can change an unlocked value in the Console; setting the variable locks it.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `OPENRUM_DEFAULT_RAW_RETENTION_DAYS` | No | `14` | Days to keep raw events, from 1 to 90. |
| `OPENRUM_DEFAULT_AGGREGATE_RETENTION_DAYS` | No | `90` | Days to keep aggregates, from 1 to 730. |
| `OPENRUM_DEFAULT_SOURCEMAP_RETENTION_DAYS` | No | `0` | Days to keep Source Map files, from 0 to 3650. `0` deletes them together with their Release. |
| `OPENRUM_DEFAULT_REPLAY_RETENTION_DAYS` | No | `14` | Days to keep Session Replay segments in object storage, from 1 to 90. |

## Email (SMTP)

Optional outgoing mail for invitations, password resets, open-registration verification and test emails. Set `SMTP_HOST` to configure it here, or leave it empty and use the Console (**System Settings → Email service**). When the deployment sets it, the Console shows the server read-only.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `SMTP_HOST` | No | empty | Mail server host name, without a scheme or port. When empty, no deployment mail server is configured and every other `SMTP_*` value must also be empty. |
| `SMTP_PORT` | No | `587`, `465` for `tls`, `25` for `none` | Server port, from 1 to 65535. |
| `SMTP_SECURITY` | No | `starttls` | `starttls` upgrades a plain connection and refuses to continue without it, `tls` encrypts from the first byte (SMTPS), and `none` sends in the clear for a trusted relay and cannot carry credentials. |
| `SMTP_USERNAME` | No | empty | Account for the mail server. Set it together with `SMTP_PASSWORD`, or leave both empty for a relay that needs no login. |
| `SMTP_PASSWORD` | No | empty | Password or app-specific SMTP password. Keep it in the runtime Secret, never in a values file. |
| `SMTP_FROM` | With `SMTP_HOST` | — | Sender address, for example `no-reply@example.com` or `OpenRUM <no-reply@example.com>`. Use a domain you control and configure SPF and DKIM for it. |

## Authentication and open registration

Optional deployment-managed open registration and external sign-in providers (Google, GitHub, LDAP and OIDC). Leave them empty to configure sign-in in the Console (**System Settings → Authentication**). First-run setup still creates the local Instance Owner account; any provider or signup setting configured here takes precedence immediately and appears read-only in the Console.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `OPENRUM_AUTH_ALLOW_SIGNUP` | No | empty | Optional `true` or `false` to lock open registration from the deployment. Leave empty to manage it in the Console (closed by default). |
| `OPENRUM_AUTH_GOOGLE_CLIENT_ID` | No | empty | Google OAuth Client ID. Setting it enables and locks the `google` provider in the Console. |
| `OPENRUM_AUTH_GOOGLE_CLIENT_SECRET` | When `OPENRUM_AUTH_GOOGLE_CLIENT_ID` is set | empty | Google OAuth Client Secret. Keep it in a runtime Secret. |
| `OPENRUM_AUTH_GOOGLE_LABEL` | No | `Google` | Display label for the deployment-managed Google sign-in button. |
| `OPENRUM_AUTH_GITHUB_CLIENT_ID` | No | empty | GitHub OAuth Client ID. Setting it enables and locks the `github` provider in the Console. |
| `OPENRUM_AUTH_GITHUB_CLIENT_SECRET` | When `OPENRUM_AUTH_GITHUB_CLIENT_ID` is set | empty | GitHub OAuth Client Secret. Keep it in a runtime Secret. |
| `OPENRUM_AUTH_GITHUB_LABEL` | No | `GitHub` | Display label for the deployment-managed GitHub sign-in button. |
| `OPENRUM_AUTH_LDAP_URL` | No | empty | LDAP server URL (`ldaps://host:636` or `ldap://host:389` upgraded via StartTLS). Setting it enables and locks the `ldap` provider. |
| `OPENRUM_AUTH_LDAP_BASE_DN` | When `OPENRUM_AUTH_LDAP_URL` is set | empty | LDAP search base DN, for example `dc=example,dc=com`. |
| `OPENRUM_AUTH_LDAP_BIND_DN` | When `OPENRUM_AUTH_LDAP_URL` is set | empty | Read-only LDAP bind DN used to search for users. |
| `OPENRUM_AUTH_LDAP_BIND_PASSWORD` | When `OPENRUM_AUTH_LDAP_URL` is set | empty | Password for `OPENRUM_AUTH_LDAP_BIND_DN`. Keep it in a runtime Secret. |
| `OPENRUM_AUTH_LDAP_LABEL` | No | `LDAP` | Display label for the deployment-managed LDAP sign-in option. |
| `OPENRUM_AUTH_LDAP_USER_FILTER` | No | `(uid={username})` | LDAP search filter containing `{username}`. |
| `OPENRUM_AUTH_LDAP_ID_ATTRIBUTE` | No | `entryUUID` | Stable directory attribute used as the user's immutable subject (for example `entryUUID`, `objectGUID` or `uid`). |
| `OPENRUM_AUTH_LDAP_EMAIL_ATTRIBUTE` | No | `mail` | Directory attribute holding the user's email address. |
| `OPENRUM_AUTH_LDAP_NAME_ATTRIBUTE` | No | `displayName` | Optional directory attribute holding the user's display name. |
| `OPENRUM_AUTH_LDAP_CA_CERT` | No | empty | Optional PEM-encoded CA certificate trusted when verifying the LDAP server certificate. |
| `OPENRUM_AUTH_OIDC_ID` | No | `oidc` | Provider ID for the single flat OIDC configuration (lowercase letters, digits and hyphens). |
| `OPENRUM_AUTH_OIDC_LABEL` | No | `OIDC` | Display label for the single flat OIDC provider. |
| `OPENRUM_AUTH_OIDC_ISSUER_URL` | No | empty | HTTPS issuer URL for a single generic OIDC provider. Setting it enables and locks that provider. |
| `OPENRUM_AUTH_OIDC_CLIENT_ID` | When `OPENRUM_AUTH_OIDC_ISSUER_URL` is set | empty | Client ID for the single flat OIDC provider. |
| `OPENRUM_AUTH_OIDC_CLIENT_SECRET` | When `OPENRUM_AUTH_OIDC_ISSUER_URL` is set | empty | Client Secret for the single flat OIDC provider. Keep it in a runtime Secret. |
| `OPENRUM_AUTH_OIDC_PROVIDERS` | No | empty | Optional JSON array of multiple generic OIDC providers (`[{id, label, issuerUrl, clientId, clientSecret}]`). Contains secrets, so keep it in a runtime Secret. |
| `OPENRUM_AUTH_FEISHU_APP_ID` | No | empty | Feishu / Lark enterprise self-built application App ID. Setting this pre-configures and locks the `feishu` login provider. |
| `OPENRUM_AUTH_FEISHU_APP_SECRET` | When `OPENRUM_AUTH_FEISHU_APP_ID` is set | empty | Feishu / Lark application App Secret. Keep it in a runtime Secret. |
| `OPENRUM_AUTH_FEISHU_REGION` | No | `feishu` | Feishu / Lark region: `feishu` (China) or `lark` (International). |
| `OPENRUM_AUTH_FEISHU_LABEL` | No | `Feishu` / `Lark` | Optional display label for the deployment-managed Feishu / Lark provider (defaults to `Feishu` for `feishu` region and `Lark` for `lark` region). |
| `OPENRUM_AUTH_DINGTALK_CLIENT_ID` | No | empty | DingTalk internal enterprise application Client ID (AppKey). Setting this pre-configures and locks the `dingtalk` login provider. |
| `OPENRUM_AUTH_DINGTALK_CLIENT_SECRET` | When `OPENRUM_AUTH_DINGTALK_CLIENT_ID` is set | empty | DingTalk application Client Secret (AppSecret). Keep it in a runtime Secret. |
| `OPENRUM_AUTH_DINGTALK_LABEL` | No | `DingTalk` | Optional display label for the deployment-managed DingTalk provider. |
| `OPENRUM_AUTH_WECOM_CORP_ID` | No | empty | WeCom corporation ID (CorpID). Setting this pre-configures and locks the `wecom` login provider. |
| `OPENRUM_AUTH_WECOM_AGENT_ID` | When `OPENRUM_AUTH_WECOM_CORP_ID` is set | empty | WeCom self-built application AgentID (numeric). |
| `OPENRUM_AUTH_WECOM_CORP_SECRET` | When `OPENRUM_AUTH_WECOM_CORP_ID` is set | empty | WeCom application CorpSecret. Keep it in a runtime Secret. |
| `OPENRUM_AUTH_WECOM_LABEL` | No | `WeCom` | Optional display label for the deployment-managed WeCom provider. |

## Object storage

Optional. Needed for Source Maps and uploaded profile pictures. The `OSS_*` variables are older names for the same settings and apply when the provider is `oss`.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `OBJECT_STORAGE_PROVIDER` | No | none | `oss` or `s3`. Leave it empty to run without object storage. It is required as soon as any other `OBJECT_STORAGE_*` value is set. |
| `OBJECT_STORAGE_BUCKET` | With a provider | — | Bucket name. |
| `OBJECT_STORAGE_REGION` | With a provider | — | Bucket region. |
| `OBJECT_STORAGE_ENDPOINT` | No | provider default | Custom endpoint, for example for MinIO or an S3-compatible service. An absolute `http(s)` URL without credentials. In production it must be HTTPS, and either an Alibaba Cloud OSS host or listed in the endpoint allowlist. |
| `OBJECT_STORAGE_FORCE_PATH_STYLE` | No | `true` for `s3` with an endpoint, otherwise `false` | Use path-style addressing (`host/bucket`) instead of `bucket.host`. Most self-hosted S3-compatible services need `true`. |
| `OPENRUM_OBJECT_STORAGE_ENDPOINT_ALLOWLIST` | No | empty | Comma-separated hosts allowed as the endpoint in production. Alibaba Cloud OSS hosts are always allowed. |
| `OPENRUM_OSS_ENDPOINT_ALLOWLIST` | No | empty | Older name of `OPENRUM_OBJECT_STORAGE_ENDPOINT_ALLOWLIST`; the new name wins when both are set. |
| `AWS_ACCESS_KEY_ID` | No | — | Access key for the `s3` provider. Set it together with `AWS_SECRET_ACCESS_KEY`. When both are empty, the runtime's IAM role is used. |
| `AWS_SECRET_ACCESS_KEY` | No | — | Secret key for the `s3` provider. Set it together with `AWS_ACCESS_KEY_ID`. |
| `AWS_SESSION_TOKEN` | No | empty | Optional temporary session token read by the AWS SDK v2 environment credential chain when using temporary S3 credentials (for example STS) alongside `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. |
| `OSS_ACCESS_KEY_ID` | No | — | Access key for the `oss` provider. Set it together with `OSS_ACCESS_KEY_SECRET`. When both are empty, the runtime's RAM role is used. |
| `OSS_ACCESS_KEY_SECRET` | No | — | Secret key for the `oss` provider. Set it together with `OSS_ACCESS_KEY_ID`. |
| `OSS_BUCKET` | No | — | Older name of `OBJECT_STORAGE_BUCKET`, used when the provider is `oss`. Setting any `OSS_*` location variable selects `oss` automatically. |
| `OSS_ENDPOINT` | No | — | Older name of `OBJECT_STORAGE_ENDPOINT`, used when the provider is `oss`. |
| `OSS_REGION` | No | — | Older name of `OBJECT_STORAGE_REGION`, used when the provider is `oss`. |
| `KUBERNETES_SERVICE_HOST` | No | — | Set by Kubernetes in every Pod; do not set it yourself. It only lets the Console label static storage keys as coming from a Kubernetes Secret. |

## Encrypted credentials

Lets the Console encrypt and store credentials for notification channels, object storage, SMTP email, and external authentication providers (OAuth, OIDC, LDAP) in PostgreSQL instead of the runtime Secret.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `OPENRUM_ALLOW_MANAGED_SECRETS` | No | auto (`true` when `OPENRUM_MASTER_KEY` is set) | Optional explicit override for Console-managed encrypted credentials. Leave empty to enable automatically whenever a valid `OPENRUM_MASTER_KEY` is configured. Set `false` to disable managed credentials even if a key is present, or `true` to require `OPENRUM_MASTER_KEY` at startup. |
| `OPENRUM_MASTER_KEY` | With managed credentials | — | Base64 of exactly 32 bytes, for example from `openssl rand -base64 32`. Setting this variable automatically enables Console-managed credentials for notification channels, object storage, SMTP email, and external authentication providers (OAuth, OIDC, LDAP) unless `OPENRUM_ALLOW_MANAGED_SECRETS=false`. Never stored in PostgreSQL; back it up securely, because encrypted credentials cannot be read without it. |
| `OPENRUM_MASTER_KEY_ID` | No | `v1` | Label stored with each encrypted value to tell key generations apart, up to 32 characters. |

## Storage pressure guard

Optional protection for low ClickHouse disk space. The ratios must satisfy hard stop < critical ≤ recovery < warning.

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED` | No | `false` | Turns the guard on. It is opt-in because some hosted ClickHouse services do not let applications read `system.disks`. |
| `OPENRUM_STORAGE_WARNING_FREE_RATIO` | No | `0.15` | Free-space ratio below which storage pressure is reported. Greater than 0 and at most 1. |
| `OPENRUM_STORAGE_CRITICAL_FREE_RATIO` | No | `0.10` | Free-space ratio below which emergency sampling starts. |
| `OPENRUM_STORAGE_HARD_STOP_FREE_RATIO` | No | `0.05` | Free-space ratio below which Ingest stops accepting events. |
| `OPENRUM_STORAGE_RECOVERY_FREE_RATIO` | No | `0.10` | Free-space ratio that must be reached before emergency sampling and the hard stop are released. |
| `OPENRUM_STORAGE_EMERGENCY_SAMPLE_RATE` | No | `0.10` | Sampling cap pushed to Browser SDKs while the guard is active, from 0 to 1. |
| `OPENRUM_STORAGE_POLL_INTERVAL` | No | `30s` | How often ClickHouse disk capacity is checked, from `10s` to `10m`. |
