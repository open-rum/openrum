---
title: Capacity planning
description: Estimate dependency and service capacity from measured traffic, not Demo volume.
appliesTo: Alpha
---

Compose Demo volume exists for product evaluation and says nothing about production sizing. Capacity planning starts from measured Page Views, Custom Events, error rates, API Request volume and retention windows.

## Inputs to collect

- Peak Events per second and daily Event volume
- Session length and Events per Session
- Error, API Request and static resource sample rates
- Raw and aggregate retention days
- Source Map Artifact size and upload frequency

Multiply expected traffic by the sample rates before sizing anything. At the default rates an Instance stores every Page View and error but only one in five API Requests, so a naive Event-per-second figure overstates ClickHouse load and understates it as soon as `apiSampleRate` is raised. Static resource Events are the largest stream: a page view can load dozens of assets, so the default `resourceSampleRate` of `0.1` keeps them near a few Events per page view, and every point above it adds load roughly in proportion.

The Project Rate Limit is measured in Ingest requests rather than Events. Convert peak Events per second using the measured average Events per request, keep operational headroom, and treat the result as a load-test input. See [Rate limits](/docs/product/rate-limits/#size-a-project-limit) for the formula and failure semantics.

## Dependency pressure

Read this alongside [Architecture](/docs/self-hosting/architecture/): Kafka is the only dependency whose failure drops Events, which is why its retention headroom is sized first.

| Dependency     | Watch                                                         |
| -------------- | ------------------------------------------------------------- |
| Kafka          | Produce acknowledgement P99, consumer lag, retention headroom |
| ClickHouse     | Insert success, query latency, disk growth                    |
| PostgreSQL     | Connections, control-plane write latency                      |
| Redis          | Memory and eviction behavior under quotas                     |
| Object storage | Artifact size, upload failures                                |

## Starting hardware specifications

These baselines separate lightweight evaluation from a production host running all services. Always size above these floors if your measured traffic, retention window or concurrent query load exceeds them.

| Tier | CPU & RAM | Storage | Notes |
| --- | --- | --- | --- |
| **Minimum verification / evaluation** | 4 vCPU, 8 GiB RAM | 40 GiB SSD | Enough to run `docker-compose.yml` or validate a staging deployment; do not use for sustained production traffic |
| **Single-node deployment starting point** | 4–8 vCPU, 16 GiB RAM | 100+ GiB SSD (NVMe preferred) | Runs `production.compose.yml` with bundled PostgreSQL, ClickHouse, Kafka and Redis. Keep ClickHouse memory guardrails enabled (`deploy/compose/clickhouse/config.d/openrum-standalone.xml` or `openrum-cluster.xml`: `mark_cache_size` and `primary_index_cache_size` capped at `256 MiB`, `uncompressed_cache_size` `0`, `max_server_memory_usage_to_ram_ratio` `0.55`, `CLICKHOUSE_MAX_THREADS=4`, Consumer worker batching defaults) and enable the storage-pressure guard |
| **Distributed deployment starting point** | Managed / HA PostgreSQL, ClickHouse, Kafka and Redis + app nodes | Sized per retention and Kafka outage buffer | Chart defaults start at `api` 2–8, `ingest` 3–20, `web` 2–6 (HPA), `consumer` scaled to Kafka partitions, `worker` 1+ |

## Port matrix and minimal firewall allowlist

Only the public edge (Caddy, Kubernetes Ingress, or your own reverse proxy / load balancer) should be reachable from the internet. Every backend service and stateful store must stay on a private network or container bridge.

| Component | Port | Exposure | Purpose |
| --- | --- | --- | --- |
| Public edge (Caddy / Ingress / LB) | TCP `80`, TCP `443` (optional UDP `443` for HTTP/3) | **Public** | Console, `/api/*`, `/sdk/*`, `/ingest/*` and ACME TLS renewal |
| `api` / `web` | TCP `8080` | Internal only | Console API & static assets behind edge |
| `ingest` | TCP `8081` | Internal only | Event intake behind edge |
| `consumer` / `worker` | TCP `8082` / `8083` | Internal only | Health probes and Prometheus `/metrics` |
| PostgreSQL | TCP `5432` | Private network only | Control plane |
| ClickHouse | TCP `9000` (native), `8123` (HTTP), `9181` (Keeper) | Private network only | Telemetry storage and queries |
| Kafka | TCP `9092` / `19092` (client), `9093` (controller) | Private network only | Durable ingest buffer |
| Redis | TCP `6379` | Private network only | Rate limits, caches and heartbeats (no auth/TLS built into OpenRUM client — keep strictly private) |

## Published figures

OpenRUM publishes single-host synthetic benchmark runs in [Benchmarks and methodology](/docs/reference/benchmarks/) (`WORKLOAD=realistic`, `BATCH_SIZE=50`, `QUERY_PROFILE=realistic` on one Apple M4 Pro host inside a shared 8 vCPU / 15.60 GiB Docker Desktop VM, single-host unified app container `openrum` + standalone ClickHouse 25.8 with `openrum-standalone.xml`, `max_threads=4`, Consumer worker batching, `parallel_view_processing=1`, and `0.55` memory ratio). Treat these as a single-host pipeline baseline—not a multi-node production certification.

| Measurement | Published single-host synthetic baseline | Evidence |
| --- | --- | --- |
| Zero-backlog safe tier (`10,000/s`, 180 s) | **10,000 events/s** (~864M/day, 200 envelopes/s at `BATCH_SIZE=50`) + **10 QPS**: 1,800,050 events, Ingest P95 `56.09 ms`, Query P95 `127.33 ms`, 0% failures, `0.07 s` catch-up, ClickHouse RAM avg `1.92` / peak `2.33 GiB` | [Benchmarks](/docs/reference/benchmarks/#benchmark-results) |
| Near-steady ceiling (`12,000/s`, 180 s) | **12,000 events/s** (~1.04B/day) + **10 QPS**: 2,160,000 events, Ingest P95 `88.87 ms`, Query P95 `155.49 ms`, 0% failures, `2.24 s` catch-up, final-minute insert rate `11,929 rows/s` | [Benchmarks](/docs/reference/benchmarks/#benchmark-results) |
| Kafka-buffered burst (`15,000/s`, 180 s) | **15,000 events/s** (~1.30B/day) + **10 QPS**: 2,700,050 events, final-minute insert rate `14,955 rows/s`, `13.14 s` catch-up, **0 lost events, 0 OOMs, 0 restarts, Query P95 `181.07 ms`** | [Benchmarks](/docs/reference/benchmarks/#benchmark-results) |
| ClickHouse bytes per stored Event | Workload-dependent (varies with URL/stack/attribute payload and compression) | Measure on your own retention sample |
| Kafka retention needed per hour of traffic | Workload-dependent (size from measured envelope byte rate × outage buffer) | Measure on your own traffic |

Before exposing a production Instance, run the load harness against your own workload profile, review [External dependencies](/docs/self-hosting/dependencies/), and configure the disk, inode, fill-prediction and Kafka retention-headroom protections described in [Data retention and disk management](/docs/self-hosting/storage-pressure/).
