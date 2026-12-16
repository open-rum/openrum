---
title: Capacity planning
description: Estimate dependency and service capacity from application traffic and retention.
appliesTo: Alpha
---

## Estimate disk space from daily page views

At **100,000 page views (PV) a day**, assume **10 reported events per PV** on average. That gives one million events and adds **1.6 GB per day** with about **23 GB** retained once each retention window fills. Start with a **100 GB SSD** on a single host.

| Daily PV | Added per day | Retained data | Suggested host SSD |
| ---: | ---: | ---: | ---: |
| 10,000 | 160 MB | 2.3 GB | 100 GB |
| 100,000 | 1.6 GB | 23 GB | 100 GB |
| 500,000 | 8 GB | 115 GB | 250 GB |
| 1,000,000 | 16 GB | 230 GB | 500 GB |
| 5,000,000 | 80 GB | 1.15 TB | 2 TB |

**These are illustrative assumptions.** Storage per PV has no measured fixed value. The table uses decimal units and counts copies in both Kafka and ClickHouse. Test peak writes and concurrent queries separately before choosing a single host.

### How many events does a page view generate?

This example uses the default sampling rates for a regular project.

| Event type | Assumed count per PV | Sample rate | Average reported per PV |
| --- | ---: | ---: | ---: |
| Page view | 1 | 100% | 1 |
| Web Vitals | 4 | 100% | 4 |
| API requests | 10 | 20% | 2 |
| Successful static resource loads | 30 | 10% | 3 |
| **Total** | **45** | — | **10** |

The SDK samples by session. These averages apply across many sessions. The number of Web Vitals varies with browser support, navigation and user interaction. Add errors, failed resource loads and custom events separately. One upload request can carry multiple events.

### Calculation

Assume each reported event takes 0.5 KB on average in the raw ClickHouse table and 1 KB in Kafka. Aggregate storage depends on grouping dimensions and the number of distinct values. This example reserves another 1 KB per PV for aggregates. Replace these assumptions with observed disk usage.

| Data | Assumed disk space per PV | Default retention | Space at 100,000 daily PV |
| --- | ---: | ---: | ---: |
| ClickHouse raw events | 5 KB | 14 days | 7 GB |
| ClickHouse aggregates | 1 KB | 90 days | 9 GB |
| Kafka messages | 10 KB | 7 days | 7 GB |

Daily additions equal daily PV × 16 KB. With steady traffic, retained data totals **daily PV × 230 KB** across the three windows. At 100,000 daily PV, extending raw retention from 14 to 30 days adds about 8 GB.

Choose a disk above **(retained data + 40 GB) ÷ 0.7**, starting at 100 GB for production. This example reserves 40 GB for the OS, images, logs, PostgreSQL and other services. Keep at least 30% free for merges, delayed cleanup and traffic spikes. Budget separately for local backups, extra replicas and object storage. See [retention and disk management](/docs/self-hosting/storage-pressure/).

## Starting hardware specifications

| Use | CPU and memory | Disk | Notes |
| --- | --- | --- | --- |
| Minimum | 4 vCPUs, 8 GB | 40 GB SSD | Evaluation only |
| Recommended single host | 8 vCPUs, 16 GB | At least 100 GB, preferably NVMe SSD | Size from the table above and keep ClickHouse memory limits and storage protection enabled |
| **Distributed deployment starting point** | Managed / HA PostgreSQL, ClickHouse, Kafka and Redis + app nodes | Sized per retention and Kafka outage buffer | Chart defaults start at `api` 2–8, `ingest` 3–20, `web` 2–6 (HPA), `consumer` scaled to Kafka partitions, `worker` 1+ |

## Inputs to collect

During a trial, measure disk growth for each store over several representative days before any data expires. Divide each increase by page views over the same period and replace the assumptions above. If data already expires, use new writes for the period. Count Console monitoring, load tests and custom events unrelated to page views separately.

Size for the actual sample rates of each project. Regular projects default to 20% API request sampling. The built-in **OpenRUM Console** rate can differ and is retained on upgrade. See [Project settings](/docs/product/project-settings/). A page view can load dozens of assets. Raising `resourceSampleRate` above the default `0.1` increases load roughly in proportion.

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

## Port matrix and minimal firewall allowlist

Only the public edge (Caddy, Kubernetes Ingress, or your own reverse proxy / load balancer) should be reachable from the internet. Every backend service and stateful store must stay on a private network or container bridge.

| Component | Port | Exposure | Purpose |
| --- | --- | --- | --- |
| Public edge (Caddy / Ingress / LB) | TCP `80`, TCP `443` (optional UDP `443` for HTTP/3) | **Public** | Console, `/api/*`, `/sdk/*`, `/ingest/*` and ACME TLS renewal |
| `api` / `web` | TCP `8080` | Internal only | Console API & static assets behind edge |
| `ingest` | TCP `8081` | Internal only | Event intake behind edge |
| `consumer` / `worker` | TCP `8082` / `8083` | Internal only | Health probes and Prometheus `/metrics` |
| PostgreSQL | TCP `5432` | Private network only | Control plane |
| ClickHouse | TCP `9000` (native), `8123` (HTTP), `9181` (only when using Keeper) | Private network only | Telemetry storage and queries |
| Kafka | TCP `9092` / `19092` (client), `9093` (controller) | Private network only | Durable ingest buffer |
| Redis | TCP `6379` | Private network only | Rate limits, caches and heartbeats (no auth/TLS built into OpenRUM client — keep strictly private) |

## Published figures

OpenRUM publishes single-host synthetic benchmark runs in [Benchmarks and methodology](/docs/reference/benchmarks/) (`WORKLOAD=realistic`, `BATCH_SIZE=50`, `QUERY_PROFILE=realistic` on one Apple M4 Pro host inside a shared 8 vCPU / 15.60 GiB Docker Desktop VM, single-host unified app container `openrum` + standalone ClickHouse 25.8 with `openrum-standalone.xml`, `max_threads=4`, Consumer worker batching, `parallel_view_processing=1`, and `0.55` memory ratio). Treat these as a single-host pipeline baseline—not a multi-node production certification.

| Measurement | Published single-host synthetic baseline | Evidence |
| --- | --- | --- |
| Historical run on 2026-12-06 | 180 s per tier with 10 QPS. 10,000 EPS was the highest tested tier with no first-check gap. Daily page views and production capacity remain untested | [Method and limits](/docs/reference/benchmarks/) |
| ClickHouse bytes per stored Event | Workload-dependent (varies with URL/stack/attribute payload and compression) | Measure on your own retention sample |
| Kafka retention needed per hour of traffic | Workload-dependent (size from measured envelope byte rate × outage buffer) | Measure on your own traffic |

Before exposing a production Instance, run the load harness against your own workload profile, review [External dependencies](/docs/self-hosting/dependencies/), and configure the disk, inode, fill-prediction and Kafka retention-headroom protections described in [Data retention and disk management](/docs/self-hosting/storage-pressure/).
