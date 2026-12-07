# 2026-12-06 单机 8C16G 统一应用容器（`openrum`）阶梯基准测试报告

本次测试基于 commit `c3c282b`（`c3c282bfa87561e13ff7d1b87f3c5e0545cef3ef`），在 **8 vCPU / 15.60 GiB 内存** 的 Docker Desktop 虚拟机内，对 **单机模式（统一应用容器 `openrum` / `/app/openrum-server`）+ ClickHouse 25.8 standalone** 拓扑（全部使用仓库默认参数，包括 `OPENRUM_CONSUMER_FLUSH_INTERVAL=200ms`）执行了 **8,000 / 10,000 / 12,000 / 15,000 events/s** 四档阶梯压测。每档持续 `180 s` 并同步叠加 `10 QPS` 高基数多时间窗真实查询画像，每档之间删卷重建以消除跨档热数据干扰。

结构化基准数据集已沉淀在 [`results/2026-12-06/single-host-8c16g-stepped.json`](results/2026-12-06/single-host-8c16g-stepped.json)。

> **口径声明**：本报告所有数据均来自一台 Apple M4 Pro 开发机（共享 8 vCPU / 15.60 GiB 内存的 Docker Desktop 虚拟机）上的 180 秒合成负载测试，用于观测单机链路行为与容量水位，**不构成生产集群容量认证或长稳 SLA 承诺**。历史记录 [`local-capacity-2026-09-18.md`](local-capacity-2026-09-18.md) 与 [`local-capacity-2026-12-03.md`](local-capacity-2026-12-03.md) 原样保留。

## 机器、拓扑与配置

| 项目          | 配置                                                                                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 主机          | Apple M4 Pro（`Mac16,11`），arm64                                                                                                                                                                       |
| Docker 虚拟机 | Docker Desktop 29.4.0 / Compose 5.1.1，**8 vCPU / 15.60 GiB RAM**（`16,748,310,528` 字节，所有容器共享）                                                                                                |
| 应用拓扑      | 统一应用容器 `openrum`（同时承载 API / Ingest / Consumer / Worker）+ 静态前端反代 `web`                                                                                                            |
| 数据服务      | ClickHouse `25.8.33.6` standalone（`openrum-standalone.xml`，`ReplacingMergeTree`，无内置 Keeper）；Kafka `4.1.1`（1 Broker、12 分区）；PostgreSQL 16；Redis 7.2                                        |
| 关键运行参数  | `CLICKHOUSE_MAX_THREADS=4`、`OPENRUM_CONSUMER_WORKERS=12`、`OPENRUM_CONSUMER_WORKER_BATCH_ROWS=500`、`OPENRUM_CONSUMER_WORKER_LINGER=100ms`、`OPENRUM_CONSUMER_MAX_BATCH_ROWS=10000`、`OPENRUM_CONSUMER_PARALLEL_VIEWS=true`、`OPENRUM_CONSUMER_FLUSH_INTERVAL=200ms`（仓库 Compose 默认）、`max_server_memory_usage_to_ram_ratio=0.55` |
| 负载画像      | `WORKLOAD=realistic`、`BATCH_SIZE=50`、`QUERY_PROFILE=realistic`、`TARGET_QPS=10`、每档 `180 s`、档间删卷重建                                                                                           |
| 压测器        | 两个 `grafana/k6` 容器（写入与查询分离），与被测服务共享同一 Docker 虚拟机                                                                                                                              |
| 宿主机干扰    | 同一 Docker 虚拟机内常驻 `openrum-verify-control-plane`（本地 kind 节点，非独占压测机）                                                                                                                 |
| 源码版本      | commit `c3c282bfa87561e13ff7d1b87f3c5e0545cef3ef`                                                                                                                                                       |

## 写入流水线与 ClickHouse 护栏设计

当前版本围绕单机与集群高吞吐写入做了完整的端到端优化：

- **Worker 侧按消息聚批（at-least-once）**：每个 Consumer worker 将多条 Kafka 消息聚合成一组（默认 `OPENRUM_CONSUMER_WORKER_BATCH_ROWS=500` 行或 `OPENRUM_CONSUMER_WORKER_LINGER=100ms`），整组写入 ClickHouse 成功后再发布死信并按批同步提交 offset；失败时携带同一批预处理事件整组重试，既保证 offset 不越过未落盘数据，又保持去重 token 一致。
- **`ExpectedProducers` 齐员立即刷盘**：当全部活跃 worker 均就位等待合批时立即触发写入，`OPENRUM_CONSUMER_FLUSH_INTERVAL`（默认 `200ms`）仅在部分 worker 空闲时兜底延迟上限。
- **双缓冲并发 flusher**：共享写入器最多并发执行 2 个 ClickHouse 写入批次（单批上限默认 `OPENRUM_CONSUMER_MAX_BATCH_ROWS=10000`、`32 MiB`，单次尝试超时 `5 s`），重试在 flusher 内部执行，不阻塞全局合批。
- **非关键路径异步化**：已接受事件的用量统计（usage）与 Redis `markQueryable` 标记在应答生产者之后投递到有界后台队列执行（队列满时退化为内联），避免拖慢写入关键路径。
- **并行物化视图与 standalone 去重窗口**：默认开启 `OPENRUM_CONSUMER_PARALLEL_VIEWS=true`（`parallel_view_processing=1`）让同一次 insert 触发的物化视图并行执行；Migration `0014` 为 standalone 原始表与 rollup 表设置 `non_replicated_deduplication_window=1000`，写入会话开启 `deduplicate_blocks_in_dependent_materialized_views=1`，防止写入重试引起物化视图重复计数。
- **ClickHouse 单机内存护栏**：`deploy/compose/clickhouse/config.d/openrum-standalone.xml` 将 `mark_cache_size` 与 `primary_index_cache_size` 收敛至 `256 MiB`、`uncompressed_cache_size=0`、`max_server_memory_usage_to_ram_ratio=0.55`，停用 7 个高开销系统日志表并仅保留 3 天 TTL 的 `query_log`，搭配 `CLICKHOUSE_MAX_THREADS=4` 防止并发查询抢占写入 CPU。

## 一、8,000 → 15,000 events/s 阶梯压测实测结果（每档 180 s）

全部 6 个高频控制台查询端点均由物化视图承载。验收门槛为：零丢数、零重复、零请求/检查/调度失败、零 OOM/重启/查询异常，且 Query P95 `< 500 ms`、停压追平 `< 30 s`。

### 吞吐、延迟与追平表现

| 档位 (EPS) | 实际写入 (Acc = Str = Unq) | 写入 P50 / P95 / P99 (ms)   | 查询 P50 / P95 / P99 (ms)     | 首次核对积压 (条) | 停压追平  | CH 平均批次 (insert 次数) | 末分钟入库速率    | 结论   |
| ---------- | -------------------------- | --------------------------- | ----------------------------- | ----------------- | --------- | ------------------------- | ----------------- | ------ |
| **8,000**  | `1,440,000`                | `10.84` / `47.00` / `66.72` | `57.87` / `99.92` / `116.59`  | `0`               | `0.06 s`  | `2,054.2` 行（`701` 次）  | `7,772 rows/s`    | `pass` |
| **10,000** | `1,800,050`                | `15.98` / `56.09` / `78.93` | `70.93` / `127.33` / `163.66` | `0`               | `0.07 s`  | `2,472.6` 行（`728` 次）  | `9,721 rows/s`    | `pass` |
| **12,000** | `2,160,000`                | `32.57` / `88.87` / `117.82`| `91.23` / `155.49` / `188.77` | `4,350`           | `2.24 s`  | `3,130.4` 行（`690` 次）  | `11,929 rows/s`   | `pass` |
| **15,000** | `2,700,050`                | `30.35` / `85.44` / `113.92`| `105.97` / `181.07` / `204.48`| `81,700`          | `13.14 s` | `3,604.9` 行（`749` 次）  | `14,955 rows/s`   | `pass` |

> 全部 4 档均保持 **0% Ingest/Query 错误率、0 丢弃迭代、0 丢数、0 重复、0 失败批次、0 次 ClickHouse `code 241` OOM、0 次查询异常、0 次容器重启**。由于 `15,000 events/s` 档停压首次核对积压 `81,700` 条、追平耗时 `13.14 s`，未满足可选档位的快速追平条件（`<= 5 s`），可选的 `18,000 events/s` 档位按计划跳过。

### 容器资源占用（Docker stats 10 秒采样）

| 档位 (EPS) | ClickHouse CPU 均 / 峰 | ClickHouse 内存均 / 峰 | `openrum` CPU 均 / 峰 | `openrum` 内存均 / 峰 | Kafka CPU 均 / 峰  | Kafka 内存均 / 峰       |
| ---------- | ---------------------- | ---------------------- | --------------------- | --------------------- | ------------------ | ----------------------- |
| **8,000**  | `94.2%` / `144.8%`     | `1.93` / `2.37 GiB`    | `170.5%` / `197.1%`   | `117.1` / `140.5 MiB` | `16.8%` / `93.9%`  | `879.3` / `1,001.0 MiB` |
| **10,000** | `107.6%` / `162.9%`    | `1.92` / `2.33 GiB`    | `198.0%` / `242.2%`   | `132.4` / `150.2 MiB` | `23.1%` / `121.0%` | `826.3` / `993.0 MiB`   |
| **12,000** | `114.3%` / `159.2%`    | `1.95` / `2.45 GiB`    | `251.1%` / `270.9%`   | `145.5` / `160.8 MiB` | `24.4%` / `127.8%` | `840.5` / `1,007.0 MiB` |
| **15,000** | `130.0%` / `189.4%`    | `2.03` / `2.58 GiB`    | `306.8%` / `328.2%`   | `212.6` / `252.0 MiB` | `25.3%` / `120.2%` | `863.8` / `1,013.0 MiB` |

## 二、容量水位与拐点分析

结合 4 档 180 秒阶梯实测数据，8C16G 单机下的吞吐区间表现如下：

1. **零积压安全水位：`10,000 events/s`（约 8.64 亿事件/天）**
   - 停压首次核对积压为 **`0`**，追平仅 `0.07 s`；
   - 写入 P95 `56.09 ms`，并发 10 QPS 查询 P95 `127.33 ms`（稳居 `< 150 ms` 区间）；
   - ClickHouse 内存峰值 `2.33 GiB`（稳居 `0.55` 护栏内）、CPU 均值 `107.6%`，`openrum` 内存峰值 `150.2 MiB`，适合作为 8C16G 单机规划水位参考。
2. **近稳态上限：`12,000 events/s`（约 10.4 亿事件/天）**
   - 停压首次核对仅产生极轻微在途积压（`4,350` 条，约 0.36 秒流量），`2.24 s` 即可追平，末分钟入库速率达 `11,929 rows/s`；
   - 写入 P95 `88.87 ms`，查询 P95 `155.49 ms`。
3. **洪峰缓冲区间：`15,000 events/s`（约 13.0 亿事件/天）**
   - `15,000 events/s` 下末分钟入库速率达到 `14,955 rows/s`，Kafka 形成 `81,700` 条缓冲积压，停压后 `13.14 s` 完全追平；
   - 全程保持 **0 丢数、0 重复、0 OOM、0 重启**，写入 P95 `85.44 ms`、查询 P95 `181.07 ms`，ClickHouse 内存峰值仅 `2.58 GiB`。若持续业务流量超过单机安全水位，建议切换至 Kubernetes / Helm 水平扩展 `ingest`、`consumer`（匹配 Kafka 分区数）并部署独立 ClickHouse 节点。

## 在本地复测

仅适用于本地 Compose 拓扑，**切勿对生产实例执行**。

```sh
# 1. 启动单机模式（统一应用容器 openrum）+ ClickHouse standalone 栈
OPENRUM_CLICKHOUSE_CONFIG=openrum-standalone.xml \
docker compose --env-file deploy/compose/.env.example \
  -f deploy/compose/docker-compose.yml up -d --build --wait

# 2. 创建隔离测试项目与凭据（保存在被 Git 忽略的私有目录）
go run ./tests/load/local-fixture .openrum/benchmark-10k

# 3. 执行 10,000 events/s + 10 QPS、持续 180s 的高基数并发压测
WORKLOAD=realistic BATCH_SIZE=50 QUERY_PROFILE=realistic \
PREALLOCATED_VUS=128 MAX_VUS=256 \
OPENRUM_BENCHMARK_API_URL=http://openrum:8080 \
OPENRUM_BENCHMARK_INGEST_URL=http://openrum:8080/ingest/v1/envelope \
node tests/load/run-local.mjs .openrum/benchmark-10k stepped-10k-180s 10000 10 180s

# 4. 压测完成后撤销临时项目与凭据
go run ./tests/load/local-fixture revoke <步骤2输出的测试项目ID>
```
