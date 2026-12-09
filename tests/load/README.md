# Ingest and query load tests

This directory contains protocol-valid k6 workloads and a local orchestration harness for testing OpenRUM end to end. A successful HTTP response from Ingest only means Kafka acknowledged the envelope; end-to-end verification against ClickHouse (`accepted = stored = uniqExact(event_id)`) is mandatory.

## Workloads and parameters

### Ingest (`ingest.js` / `ingest-production.js`)

| Variable                       | Default        | Description                                                                                                                                                                                                                                                 |
| ------------------------------ | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EVENT_RATE`                   | `10000`        | Target accepted events per second (`rate = ceil(EVENT_RATE / BATCH_SIZE)` requests/s).                                                                                                                                                                      |
| `BATCH_SIZE`                   | `100`          | Events per envelope (`1..100`). Use `25` or `50` to better reflect real Browser SDK batches, or `100` for high-rate stress runs so per-IP request-rate limits are not the bottleneck.                                                                       |
| `WORKLOAD`                     | `custom`       | `custom` (100% custom events), `mixed` (40% custom / 20% PV / 20% API / 10% LCP / 10% error, single route), or `realistic` (same 40/20/20/10/10 mix with 24 routes, 20 API endpoints, all 5 Web Vitals, 18 errors with multi-frame stacks, and 3 releases). |
| `DURATION`                     | `30s`          | k6 constant-arrival-rate duration (for example `60s`, `300s`, `15m`).                                                                                                                                                                                       |
| `PREALLOCATED_VUS` / `MAX_VUS` | `200` / `1000` | k6 VU pool sizing (`run-local.mjs` defaults to `32` / `256`).                                                                                                                                                                                               |

Run `node --test tests/load/events.test.mjs` after changing `events.mjs` to verify all workloads stay compliant with `packages/protocol/schema/envelope-v1.json`.

### Query (`query-production.js`)

| Variable        | Default  | Description                                                                                                                                                                                                                                                                                            |
| --------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `QUERY_RATE`    | `100`    | Target API requests per second.                                                                                                                                                                                                                                                                        |
| `QUERY_PROFILE` | `legacy` | `legacy` queries `overview`, `issues`, `performance`, `apis`, `usage` evenly over the last `1h`. `realistic` mixes `1h` (60%), `6h` (25%) and `24h` (15%) windows across weighted console endpoints (`overview` 30%, `issues` 25%, `apis` 20%, `performance` 15%, `usage` 7%, `behavior/sessions` 3%). |
| `DURATION`      | `15m`    | k6 constant-arrival-rate duration.                                                                                                                                                                                                                                                                     |

## Standalone ingest run

1. Start PostgreSQL, ClickHouse, Kafka, Redis, Ingest, and Consumer. Apply both database migrations first.
2. Create a production Project whose allowed origins include `https://load.example.com`, and copy its one-time write key.
3. Run a unique test:

   ```sh
   RUN_ID="load-$(date +%s)" WORKLOAD=realistic BATCH_SIZE=50 EVENT_RATE=2000 DURATION=60s \
   OPENRUM_WRITE_KEY='orr_pk_...' k6 run tests/load/ingest.js
   ```

4. Record the `openrum_accepted_events` total from k6, wait until `openrum_consumer_data_freshness_seconds` returns below 60, then query ClickHouse:

   ```sql
   SELECT count(), uniqExact(event_id)
   FROM rum_events FINAL
   WHERE attributes['tag.load_run_id'] = 'load-<timestamp>';
   ```

`count()` and `uniqExact(event_id)` must equal the k6 accepted total. Any mismatch is silent loss or duplication and fails the run. For burst testing, set `EVENT_RATE=30000 BATCH_SIZE=100 DURATION=5m`; Kafka lag must recover below 60 seconds within 15 minutes. Run capacity tests against an isolated environment, never a shared production Project.

## Concurrent local benchmark (`run-local.mjs`)

`run-local.mjs` runs Ingest and Query concurrently inside Docker k6 containers, samples `docker stats` and Consumer Prometheus metrics every 10 seconds, polls ClickHouse reconciliation every 1 second for the first 15 checks (then every 5 seconds), and saves `run.json`, `ingest.json`, and `query.json` into the private fixture directory.

See [`docs/benchmarks/local-capacity-2026-12-06.md`](../../docs/benchmarks/local-capacity-2026-12-06.md) for the current All-in-One + ClickHouse standalone reproduction commands, or [`docs/benchmarks/local-capacity-2026-12-03.md`](../../docs/benchmarks/local-capacity-2026-12-03.md) for the historical split-service variant setup.

For production-like evidence, point `OPENRUM_INGEST_URL` and `OPENRUM_API_URL` at their intended ingress paths. Sending both scenarios through the local Compose Web proxy also measures that single proxy and is only an overload rehearsal. A request that times out at k6 can still be Kafka-acknowledged after the client gives up; record these ambiguous outcomes separately, reconcile the tagged stored total, and rely on unique event IDs for safe retry deduplication.
