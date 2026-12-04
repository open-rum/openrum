# Benchmark evidence index

OpenRUM publishes benchmark results only when the method, topology, inputs, acceptance criteria and limitations are retained in the repository. Synthetic load is tagged; production user data is never copied into a benchmark dataset.

- [`initial-capacity.md`](initial-capacity.md) records the 2026-09-03 single-machine overload rehearsal. It failed the release gate and is diagnostic evidence, not a production capacity claim.
- [`local-capacity-2026-09-18.md`](local-capacity-2026-09-18.md) records the local hardware, mixed-workload 5-minute baseline rerun, query pruning, Consumer tuning, rejected experiments and safe reproduction/cleanup procedure.
- [`local-capacity-2026-12-03.md`](local-capacity-2026-12-03.md) records the upgraded high-cardinality (`WORKLOAD=realistic`) and multi-window (`QUERY_PROFILE=realistic`) test methodology, persistent ClickHouse single-host memory guardrails (`openrum-cluster.xml`, eliminating code 241 OOM), and the follow-up materialized view optimizations (`0012` + `0013` covering `performance_metrics_1m`, `session_metrics_1h`, and `issue_metrics_5m.error_stack`) that brought sustained single-host throughput to 3,000 events/s (300s) with 247.44 ms query P95 and zero raw `rum_events` queries.
- `apps/site/src/content/evidence/local-capacity-2026-09-18.json` is the current structured evidence rendered on the homepage and public Benchmarks page. Host RAM and Docker VM RAM are reported separately. The older `local-overload-2026-09-03.json` remains historical evidence.
- `results/2026-09-18/` and `results/2026-12-03/` retain sanitized k6 summaries and discovery runs, including failed load levels. Short passing runs must not be described as production capacity.
- `tests/load/run-local.mjs` runs concurrent local ingest/query tests (supporting `WORKLOAD=custom|mixed|realistic`, `BATCH_SIZE`, and `QUERY_PROFILE=legacy|realistic`), records hardware and resources, and verifies accepted/stored/unique event counts.
- `tests/load/ingest-production.js` and `tests/load/query-production.js` are the reproduction entry points.

Before publishing another result, include an immutable run ID, exact OpenRUM commit, k6 output, topology/resource limits, event reconciliation, maximum Kafka lag, recovery time and ClickHouse saturation evidence.
