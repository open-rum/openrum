# 2026-12-03 本地单机高基数压测与 ClickHouse 内存治理复测

<!-- cspell:ignore GOARCH -->

本次测试是对 [`local-capacity-2026-09-18.md`](local-capacity-2026-09-18.md) 的方法升级与跟进诊断，聚焦两件事：

1. 将单机 ClickHouse 内存护栏与系统日志表瘦身固化进仓库默认配置 `deploy/compose/clickhouse/config.d/openrum-cluster.xml`，验证是否彻底消除此前的 **ClickHouse code 241 全局内存保护报错**；
2. 升级 `tests/load/` 压测脚本，消除旧版“单一路由、固定 100 条大批次、单行 27 字节堆栈、仅查 1 小时热窗”的失真，在**高基数真实画像 + 更小批次 + 多时间窗**下重新摸底单机瓶颈。

这是开发机上的真实合成负载测试，不是云集群测试、生产容量认证或并发用户数承诺。历史基线 [`local-capacity-2026-09-18.md`](local-capacity-2026-09-18.md) 保持原样保留。

## 机器与拓扑

| 项目     | 本次配置                                                                                                                      |
| -------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 主机     | Apple M4 Pro，12 核 CPU，24 GiB 内存，arm64                                                                                   |
| 系统     | macOS Darwin 27.3.0                                                                                                           |
| Docker   | 29.4.0，虚拟机 12 vCPU / 7.75 GiB 内存                                                                                        |
| 应用     | API、Ingest、Consumer 各一个隔离测试副本，当前工作区 `linux/arm64` 二进制                                                     |
| 数据服务 | Kafka 4.1.1（1 Broker、12 分区）；ClickHouse 25.8 单节点（启用 `openrum-cluster.xml` 单机内存护栏）；PostgreSQL 16；Redis 7.2 |
| 压测器   | k6 容器（与被测服务共享同一 Docker 虚拟机）                                                                                   |
| 其他负载 | 同一 Docker 虚拟机内仍常驻 `openrum-verify-control-plane`（kind 节点，约 1.26 GiB RAM / 12–17% CPU），非独占压测机            |
| 源码     | HEAD `53432dd` + 本次 `openrum-cluster.xml` 与 `tests/load/` 变更                                                             |

## 本次治理与测试方法升级

1. **ClickHouse 单机内存护栏（持久化进 `deploy/compose/clickhouse/config.d/openrum-cluster.xml`）**：
   - 压测前检查发现，ClickHouse 默认配置在 7.75 GiB 共享虚拟机里开启了 5 GiB `mark_cache_size`、5 GiB `primary_index_cache_size`，且 `system.asynchronous_metric_log` 已膨胀到 2.05 亿行、`system.text_log` 477 万行、`system.trace_log` 448 万行，空闲常驻内存高达 **1.90 GiB**。
   - 在 `openrum-cluster.xml` 中将 `mark_cache_size` / `primary_index_cache_size` 收敛到 `256 MiB`、`uncompressed_cache_size` 设为 `0`、`max_server_memory_usage_to_ram_ratio` 设为 `0.65`，关闭 7 个非必要系统日志表（`asynchronous_metric_log`、`metric_log`、`trace_log`、`text_log`、`processors_profile_log`、`part_log`、`opentelemetry_span_log`），保留 3 天 TTL 的 `query_log`。
   - 重启后 ClickHouse 空闲内存降至 **909 MiB（直降约 1 GiB）**，全部 8 轮压测累计写入 263 万行期间 **0 次 code 241 OOM**。
2. **高基数写入画像（`WORKLOAD=realistic`、`tests/load/events.mjs`）**：
   - 保持 40% custom / 20% PV / 20% API / 10% Web Vital / 10% error 比例，扩展为 **24 条路由**（热门与长尾分布）、**20 个 API 端点**（多方法与 200/201/400/404/500/502 状态码）、**全部 5 类 Web Vitals**（LCP/INP/CLS/FCP/TTFB）、**18 种前端错误 × 7 行多帧调用栈**（约 600 字节）与 **3 个 Release 版本**，并通过 `envelope-v1.json` 严格 AJV 校验。
   - 支持可配 `BATCH_SIZE`（本次实测 `25` 与 `50`，将 HTTP 请求频率提升至旧版的 2–4 倍）。
3. **多时间窗查询画像（`QUERY_PROFILE=realistic`、`tests/load/query-production.js`）**：
   - 时间窗混合 `1h`（60%）、`6h`（25%）、`24h`（15%）。
   - 覆盖 `overview`、`issues`、`performance`、`apis`、`usage`、`analytics/sessions` 六个端点。
   - 对比了“六端点等权（16.7% sessions）”与“贴近控制台真实权重（`overview` 30% / `issues` 25% / `apis` 20% / `performance` 15% / `usage` 7% / `analytics/sessions` 3%）”。
4. **秒级入库核对（`tests/load/run-local.mjs`）**：
   - 停压后前 15 次每 1 秒轮询一次 ClickHouse 核对 `accepted = stored = uniqExact(event_id)`，之后每 5 秒轮询，更精确观测追平耗时。

## 实测轮次汇总

完整脱敏统计保存在 [`results/2026-12-03/discovery.json`](results/2026-12-03/discovery.json)。所有轮次 **Ingest HTTP 失败率均为 0%、数据核对 100% 一致（0 丢数）、ClickHouse code 241 OOM 均为 0 次**。

| Run ID                        | 负载与配置                                                                          | 底表热行数          | 写入 P95  | 查询 P95  | 查询失败率 | 停压追平 | 通过                              |
| ----------------------------- | ----------------------------------------------------------------------------------- | ------------------- | --------- | --------- | ---------- | -------- | --------------------------------- |
| `probe-2k-b25-60s`            | 2,000/s (batch=25, 80 req/s) + 10 QPS，60s，Consumer 4w/10ms，API 4t                | 0 → 12.0 万         | 13.14 ms  | 131.94 ms | 0%         | 27.4 s   | 通过                              |
| `probe-5k-b25-60s`            | 5,000/s (batch=25, 200 req/s) + 20 QPS，60s，Consumer 8w/25ms，API 4t               | 12.0 万 → 41.6 万   | 86.32 ms  | 983.07 ms | 0%         | 171.0 s  | 未通过（k6 丢弃 150 迭代）        |
| `probe-3k-b50-60s`            | 3,000/s (batch=50, 60 req/s) + 10 QPS，60s，Consumer 12w/50ms，API 4t               | 41.6 万 → 59.6 万   | 56.91 ms  | 711.14 ms | 0%         | 4.9 s    | 通过                              |
| `probe-4k-b50-60s`            | 4,000/s (batch=50, 80 req/s) + 10 QPS，60s，Consumer 12w/50ms，API 4t               | 59.6 万 → 83.5 万   | 32.22 ms  | 515.55 ms | 0%         | 2.4 s    | 未通过（k6 丢弃 18 迭代）         |
| `sustained-3k-realistic-300s` | 3,000/s (batch=50) + 10 QPS（等权 16.7% sessions），300s，Consumer 12w/50ms，API 4t | 83.5 万 → 173.5 万  | 511.72 ms | 10,013 ms | 12.87%     | 120.2 s  | 未通过（CPU 饱和超时）            |
| `sustained-2k-realistic-300s` | 2,000/s (batch=50) + 10 QPS（等权 16.7% sessions），300s，Consumer 12w/50ms，API 2t | 173.5 万 → 233.5 万 | 253.66 ms | 10,046 ms | 46.22%     | 111.2 s  | 未通过（热窗 233 万行全表扫超时） |
| `weighted-3k-b50-60s`         | 3,000/s (batch=50) + 10 QPS（真实权重 3% sessions），60s，Consumer 12w/50ms，API 2t | 233.5 万 → 251.5 万 | 75.19 ms  | 3,372 ms  | 0.83%      | 6.1 s    | 未通过（5/601 查询超阈）          |
| `weighted-2k-b50-60s`         | 2,000/s (batch=50) + 10 QPS（真实权重 3% sessions），60s，Consumer 12w/50ms，API 2t | 251.5 万 → 263.5 万 | 27.93 ms  | 1,220 ms  | 0%         | 1.4 s    | 通过                              |

## 核心诊断结论

1. **ClickHouse 内存治理生效**：在 263 万行高基数热数据并发读写下，ClickHouse 采样内存稳定在 `3.0–4.5 GiB / 7.75 GiB`，彻底未再触发 code 241 OOM。
2. **新定位的真实查询瓶颈（来自 `system.query_log`）**：
   - 走物化视图的接口极轻：`overview` 平均仅读 `129` 行（`222 KiB`），`issues` 读 `996` 行（`830 KiB`），`apis` 读 `4,552` 行（`5.6 MiB`）。
   - 未走物化视图的两个接口成为高热密度下的 CPU 瓶颈：`analytics/sessions` 单次扫描 `rum_events_local` 约 **155 万行（`328.6 MiB`）**，`performance` 单次扫描约 **52 万行（`38.8 MiB`）**。
   - 当 233 万行高基数事件全部集中在最近 30 分钟内、且 `analytics/sessions` 以 16.7% 均匀占比压测时，ClickHouse CPU 飙至 760% 导致所有并发查询排队撞 10 秒超时；切回贴近真实控制台分布的 3% sessions 权重后，`2,000/s + 10 QPS` 在 251 万行热表上立即恢复 **0% 查询失败、写入 P95 27.93 ms、1.4 秒追平**。
3. **Consumer 小批次写入观察**：在 `BATCH_SIZE=25` + `5,000/s` 下，Consumer 平均每批仅写 ClickHouse 约 193 行，导致消费滞后累积；在 `BATCH_SIZE=50` + `12 workers / 50ms` 下，3,000–4,000/s 停压后仅需 2–6 秒即可追平。
4. **后续优化优先级**：为 `analytics/sessions` 与 `performance` 补充预聚合/物化视图，是在单机及中小集群上把稳定吞吐提升至 3,000–5,000/s 的最高回报点。

## 物化视图优化后复测（迁移 `0012` + `0013`）

针对上述瓶颈完成三项查询与物化视图优化：

1. **Performance 分钟级物化视图（`0012`、`performance_metrics_1m`）**：将 `routes`、`summary`、`overviewTrend`、`trend`、`facets`、`filterOptions` 全部切离 `rum_events`，改读非 Nullable TDigest 预聚合状态；
2. **Sessions 小时级物化视图与两阶段 Top-K 裁剪（`0012`、`session_metrics_1h`）**：默认排序与常规筛选先仅用轻量整型/时间戳列选出当前页 `session_id`，再仅对该页合并重聚合状态；5 维 Facets 合并为单次 `ARRAY JOIN` 扫描；事件级 `Route`/`Search`/`Query` 保留回退 `rum_events`；
3. **Issues 列表消除 `error_stack` 原表扫描（`0013`、`issue_metrics_5m.error_stack`）**：将最新原始堆栈写入 `issue_metrics_5m` 并在主查询直接带出 `Culprit`，同时将 5 维 `readFacets` 改为单次 `ARRAY JOIN` 扫描。

在相同硬件与参数（`WORKLOAD=realistic`、`BATCH_SIZE=50`、`QUERY_PROFILE=realistic`、Consumer `12w/50ms`、API `2t`）下重建隔离测试项目并复测 4 轮，**全部 4 轮 100% 通过、0 丢数、0 失败、0 次 code 241 OOM、业务查询 0 次扫描原始表 `rum_events`**：

| Run ID           | 负载与配置                                       | 底表热行数      | 写入 P95 / P99   | 查询 P95 / P99     | 查询失败率 | 停压追平 | ClickHouse CPU / 内存 | 结果 |
| ---------------- | ------------------------------------------------ | --------------- | ---------------- | ------------------ | ---------- | -------- | --------------------- | ---- |
| `v4-2k-b50-60s`  | 2,000/s (batch=50) + 10 QPS，60s                 | 0 → 12 万       | 19.70 / 72.12 ms | 161.91 / 340.45 ms | 0%         | 0.17 s   | 均 191% / 2.70 GiB    | 通过 |
| `v4-3k-b50-60s`  | 3,000/s (batch=50) + 10 QPS，60s                 | 12 万 → 30 万   | 22.09 / 93.13 ms | 197.63 / 488.09 ms | 0%         | 2.75 s   | 均 205% / 3.09 GiB    | 通过 |
| `v4-3k-b50-300s` | 3,000/s (batch=50) + 10 QPS，300s（持续 5 分钟） | 30 万 → 120 万  | 21.08 / 82.79 ms | 247.44 / 597.60 ms | 0%         | 1.70 s   | 均 259% / 2.96 GiB    | 通过 |
| `v4-4k-b50-60s`  | 4,000/s (batch=50) + 10 QPS，60s（突发探针）     | 120 万 → 144 万 | 25.00 / 82.73 ms | 392.46 / 702.31 ms | 0%         | 16.28 s  | 均 347% / 3.47 GiB    | 通过 |

`v4-3k-b50-300s` 期间（3,001 次 API 查询、120 万行高热数据）：

- `system.query_log` 核验 **0 次**业务查询扫描原始 `rum_events`；
- 单条最重查询（Session Facets）读取 `9.22 MiB`（P95 `81 ms`），Session 列表 `6.27 MiB`（P95 `113 ms`），Issues 列表 `1.63 MiB`（P95 `86 ms`），Performance 均低于 `300 KiB`；
- 单机持续稳定吞吐从 `2,000/s`（约 1.7 亿事件/天）提升至 **`3,000/s`（约 2.59 亿事件/天）**，读写并发下查询 P95 收敛至 **`247.44 ms`（`< 300 ms`）**。

## 在本地复测

仅适用于仓库默认本地 Compose 拓扑，**不要对生产执行**。先确保已应用最新版 `deploy/compose/clickhouse/config.d/openrum-cluster.xml` 并重启 ClickHouse。

```sh
# 1. 创建隔离测试身份（凭证只保存在被 Git 忽略的私有目录）
go run ./tests/load/local-fixture .openrum/benchmark-v2

# 2. 编译当前源码二进制并启动隔离服务容器（按宿主机架构设置 GOARCH）
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o .openrum/benchmark-v2/consumer ./services/consumer/cmd/consumer
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o .openrum/benchmark-v2/api ./services/api/cmd/api
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o .openrum/benchmark-v2/ingest ./services/ingest/cmd/ingest
node tests/load/consumer-variant.mjs start .openrum/benchmark-v2/consumer 12 50ms
node tests/load/service-variant.mjs api .openrum/benchmark-v2/api 2
node tests/load/service-variant.mjs ingest .openrum/benchmark-v2/ingest

# 3. 执行高基数 + 多时间窗 + 真实权重混合压测
WORKLOAD=realistic BATCH_SIZE=50 QUERY_PROFILE=realistic PREALLOCATED_VUS=128 MAX_VUS=256 \
CONSUMER_CONTAINER=openrum-benchmark-consumer \
OPENRUM_BENCHMARK_API_URL=http://openrum-benchmark-api:8080 \
OPENRUM_BENCHMARK_INGEST_URL=http://openrum-benchmark-ingest:8081/ingest/v1/envelope \
node tests/load/run-local.mjs .openrum/benchmark-v2 unique-run-id 2000 10 300s
```

压测结束后，**无论是否通过都必须恢复原环境并撤销临时身份**：

```sh
node tests/load/consumer-variant.mjs restore
docker stop --timeout 30 openrum-benchmark-api openrum-benchmark-ingest
docker rm openrum-benchmark-api openrum-benchmark-ingest
go run ./tests/load/local-fixture revoke <创建时输出的测试项目ID>
```
