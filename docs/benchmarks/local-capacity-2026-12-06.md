# 2026-12-06 单机 All-in-One 默认参数调优、5,000/s 长稳与阶梯极限压测报告

本次测试在 commit `a2eed53`（单机默认参数调优）基础上，对 **All-in-One 单容器（`openrum-server`）+ ClickHouse 25.8 standalone** 单机拓扑进行了两项正式验证：

1. **5,000 events/s 持续 5 分钟（300 s）长稳验证**：同步叠加 `10 QPS` 高基数多时间窗真实查询画像，验证单机持续写入 `150 万` 条热数据期间的延迟、零丢失与资源稳定性；
2. **3,000 → 8,000 events/s 阶梯极限压测**：每档运行 `180 s`（同步 `10 QPS` 混合查询），每档之间删卷重建以消除跨档热数据干扰，精准定位单机零积压甜点位、保守上限与 Consumer 持续入库拐点。

结构化汇总数据已沉淀在 [`results/2026-12-06/single-host-5k-and-stepped.json`](results/2026-12-06/single-host-5k-and-stepped.json)，可直接用于后续图表渲染与回归对比。

> **口径声明**：本报告所有数据均来自一台 Apple M4 Pro 开发机（共享 7.75 GiB 内存的 Docker 虚拟机）上的合成负载测试，用于评估单机默认配置下的链路表现与容量拐点，**不构成生产集群容量认证或并发用户数承诺**。历史基线 [`local-capacity-2026-09-18.md`](local-capacity-2026-09-18.md) 与 [`local-capacity-2026-12-03.md`](local-capacity-2026-12-03.md) 保持原样保留。

## 机器、拓扑与默认参数调优

| 项目          | 本次配置                                                                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 主机          | Apple M4 Pro（`Mac16,11`），12 核 CPU，24 GiB 内存，arm64，macOS Darwin 27.3.0                                                                       |
| Docker 虚拟机 | Docker Desktop 29.4.0 / Compose 5.1.1，12 vCPU / 7.75 GiB 内存（所有容器共享）                                                                       |
| 应用拓扑      | All-in-One 单容器 `openrum`（同时承载 API / Ingest / Consumer / Worker）+ 静态前端反代 `web`                                                         |
| 数据服务      | ClickHouse `25.8.33.6` standalone（`openrum-standalone.xml`，`ReplacingMergeTree`，无内置 Keeper）；Kafka `4.1.1`（1 Broker、12 分区）；PostgreSQL 16；Redis 7.2 |
| 默认调优参数  | `CLICKHOUSE_MAX_THREADS=4`、`OPENRUM_CONSUMER_WORKERS=12`、`OPENRUM_CONSUMER_FLUSH_INTERVAL=50ms`、`max_server_memory_usage_to_ram_ratio=0.55`（约 4.26 GiB 上限） |
| 负载画像      | `WORKLOAD=realistic`、`BATCH_SIZE=50`、`QUERY_PROFILE=realistic`、`QUERY_RATE=10 QPS`、`PREALLOCATED_VUS=128`、`MAX_VUS=256`                         |
| 压测器        | 两个 `grafana/k6` 容器（写入与查询分离），与被测服务共享同一 Docker 虚拟机                                                                           |
| 宿主机干扰    | 同一 Docker 虚拟机内常驻 `openrum-verify-control-plane`（kind 节点，约 1.15–1.21 GiB RAM / 6–15% CPU），非独占压测机                                  |
| 源码版本      | commit `a2eed5376f8539d5e5ef6a015c3f8221c7f3a531`                                                                                                    |

相比 `2026-12-03` 的三服务分离测试，本轮落地进仓库单机默认配置的关键改动包括：

- **All-in-One + ClickHouse standalone**：消除单机内置 Keeper 协调开销，并将单机 ClickHouse 内存护栏比例由 `0.65` 收紧至 `0.55`（保留 `mark_cache_size` 与 `primary_index_cache_size` 上限 `256 MiB`、`uncompressed_cache_size = 0`、停用 7 个高开销系统日志表），为同机 Kafka / PostgreSQL / Redis / Go 服务留出更充裕的内存余量；
- **默认 Consumer 批处理调优**：将单机默认 `OPENRUM_CONSUMER_WORKERS` 提升至 `12`（对齐 12 分区）、`OPENRUM_CONSUMER_FLUSH_INTERVAL` 设为 `50ms`，显著增大单次 ClickHouse 写入批次、降低后台合并放大；
- **单查询线程上限**：将单机默认 `CLICKHOUSE_MAX_THREADS` 设为 `4`，防止并发分析查询在持续高吞吐写入期间抢占全部 CPU。

## 一、5,000 events/s 5 分钟（300 s）长稳正式结果

在 `5,000 events/s`（约 **4.32 亿事件/天**，`BATCH_SIZE=50`，即 `100 envelopes/s`）叠加 `10 QPS` 真实查询画像下连续运行 300 秒，全场 **0 丢数、0 重复、0 失败、0 OOM、0 容器重启、0 ClickHouse 查询异常**：

| 指标项                     | 实测结果                                   |
| -------------------------- | ------------------------------------------ |
| 目标 / 持续时长            | `5,000 events/s` + `10 QPS`，`300 s`       |
| Accepted / Stored / Unique | `1,500,050` / `1,500,050` / `1,500,050`    |
| 丢失 / 失败 / 错误率       | `0` 丢失、`0` 失败、`0%` 错误率            |
| Ingest 延迟 P50 / P95 / P99 | `10.62` / `22.96` / `30.12 ms`             |
| Query 延迟 P50 / P95 / P99 | `60.59` / `98.96` / `116.78 ms`            |
| 停压追平耗时               | `0.14 s`（首次核对零积压）                 |
| ClickHouse 写入批次        | 平均 `405.4` 行/批，累计 `3,700` 次 insert |
| ClickHouse 资源占用        | CPU 均 `227.7%` / 峰 `298.0%`；内存均 `2.37 GiB` / 峰 `3.75 GiB` |
| `openrum` 容器资源占用     | CPU 均 `146.5%` / 峰 `168.2%`；内存均 `53.1 MiB` / 峰 `74.1 MiB` |
| 稳定性                     | 全容器 `0` 重启、`0` OOM、`0` 异常         |

## 二、3,000 → 8,000 events/s 阶梯极限压测（每档 180 s）

为摸清默认调优后的单机拐点与上限，按 `3,000 / 5,000 / 6,000 / 7,000 / 8,000 events/s` 逐档递增，每档持续 `180 s` + `10 QPS` 混合查询，每档结束后删卷重建。阶梯验收门槛为：零丢数、零重复、零请求/检查/调度失败、零 OOM/重启/查询异常，且 Query P95 `< 500 ms`、停压追平 `< 30 s`；触达首个非 `pass` 档位（`8,000 events/s`，标记为 `degraded`）后停止（后续 `9,000–12,000` 档未执行）。

### 吞吐、延迟与追平表现

| 档位 (EPS) | 实际写入 (Acc = Str = Unq) | Ingest P50 / P95 / P99 (ms) | Query P50 / P95 / P99 (ms) | 首次核对积压 (条) | 停压追平 | CH 平均批次 (insert 次数) | 结论 |
| ---------- | -------------------------- | --------------------------- | -------------------------- | ----------------- | -------- | ------------------------- | ---- |
| **3,000**  | `540,050`                  | `9.52` / `12.91` / `16.12`  | `32.10` / `58.46` / `68.73` | `0`               | `0.14 s` | `224.4` 行（`2,407` 次）  | `pass` |
| **5,000**  | `900,050`                  | `10.46` / `22.50` / `29.43` | `45.50` / `77.14` / `89.08` | `0`               | `0.16 s` | `400.9` 行（`2,245` 次）  | `pass` |
| **6,000**  | `1,080,050`                | `10.95` / `33.13` / `41.55` | `52.38` / `90.49` / `109.75` | `2,350`           | `2.41 s` | `531.0` 行（`2,034` 次）  | `pass` |
| **7,000**  | `1,260,050`                | `9.86` / `30.40` / `38.37`  | `53.45` / `89.12` / `106.48` | `99,450`          | `22.43 s` | `579.3` 行（`2,175` 次）  | `pass` |
| **8,000**  | `1,440,050`                | `9.53` / `28.94` / `36.43`  | `53.59` / `88.26` / `101.31` | `265,700`         | `48.03 s` | `589.5` 行（`2,443` 次）  | `degraded`（追平超 30 s） |

> 全部 5 档（含 `8,000 events/s`）均保持 **0% Ingest/Query 错误率、0 丢数、0 重复、0 次 ClickHouse `code 241` OOM、0 次查询异常、0 次容器重启**。

### 容器资源占用（Docker stats 10 秒采样）

| 档位 (EPS) | ClickHouse CPU 均 / 峰 | ClickHouse 内存均 / 峰    | `openrum` CPU 均 / 峰 | `openrum` 内存均 / 峰     | Kafka CPU 均 / 峰    | Kafka 内存均 / 峰            |
| ---------- | ---------------------- | ------------------------- | --------------------- | ------------------------- | -------------------- | ---------------------------- |
| **3,000**  | `186.9%` / `263.0%`    | `1.91` / `2.82 GiB`       | `93.8%` / `105.2%`    | `49.5` / `58.8 MiB`       | `17.7%` / `121.1%`   | `661.3` / `919.1 MiB`        |
| **5,000**  | `198.9%` / `286.4%`    | `1.75` / `2.87 GiB`       | `137.1%` / `158.4%`   | `54.2` / `77.3 MiB`       | `23.5%` / `109.5%`   | `769.7` / `999.2 MiB`        |
| **6,000**  | `198.6%` / `293.4%`    | `1.79` / `2.70 GiB`       | `154.8%` / `178.4%`   | `56.7` / `68.6 MiB`       | `24.6%` / `125.8%`   | `787.2` / `1,000.0 MiB`      |
| **7,000**  | `192.0%` / `303.8%`    | `1.81` / `2.86 GiB`       | `179.2%` / `212.4%`   | `98.6` / `138.1 MiB`      | `26.2%` / `130.0%`   | `785.5` / `978.3 MiB`        |
| **8,000**  | `182.2%` / `256.7%`    | `1.83` / `2.59 GiB`       | `175.0%` / `210.1%`   | `122.2` / `154.5 MiB`     | `24.6%` / `129.8%`   | `803.4` / `983.4 MiB`        |

## 三、拐点分析与容量水位建议

结合 5 分钟长稳与阶梯压测数据，单机默认配置下的吞吐可分为三个清晰区间：

1. **零积压甜点位：`≤ 5,000 events/s`（约 4.32 亿事件/天）**
   - 180 s 与 300 s（150 万热行）压测停压首次核对积压均为 **`0`**，追平仅 `0.14–0.16 s`；
   - 写入 P95 稳定在 `22.50–22.96 ms`，并发 10 QPS 查询 P95 为 `77.14 ms`（180 s）/ `98.96 ms`（300 s）；
   - ClickHouse 内存峰值 `3.75 GiB`（位于 `0.55` 护栏内），`openrum` 内存仅 `53–77 MiB`，推荐作为单机持续流量的默认规划水位。
2. **单机保守上限：`6,000 events/s`（约 5.18 亿事件/天）**
   - 停压首次核对仅产生极轻微积压（`2,350` 条，约 0.4 秒流量），`2.41 s` 即完全追平；
   - 写入 P95 `33.13 ms`、查询 P95 `90.49 ms`，适合作为单机长期运行或短时高峰的保守上限。
3. **Consumer 持续入库拐点与 Kafka 缓冲突增区：`7,000–8,000 events/s`（拐点约 `6,400 events/s`）**
   - 从 `7,000 events/s` 起，单容器 Consumer 的持续 ClickHouse 入库速率触及约 **`6,400 events/s`** 的平台期：7k 档首次核对积压 `99,450` 条（追平 `22.43 s`，仍通过 30 s 门槛），8k 档积压 `265,700` 条（追平 `48.03 s`，触及 30 s 追平门槛记为 `degraded`）；
   - 即使越过入库拐点，**Kafka 缓冲依然稳稳兜底**：Ingest 入口持续以 P95 `28.94–30.40 ms` 零失败接收全部流量，最终 **0 丢数、0 重复、0 OOM、0 重启**，且查询 P95 始终保持 **`< 91 ms`**（`89.12 ms` / `88.26 ms`）；
   - 当业务持续流量接近或超过 `6,000 events/s` 时，建议切换到 Kubernetes / Helm 水平扩展 `ingest`、`consumer`（匹配 Kafka 分区数）并部署独立 ClickHouse 节点。

## 在本地复测

仅适用于本地 Compose 拓扑，**切勿对生产实例执行**。使用仓库当前默认配置（`OPENRUM_CLICKHOUSE_CONFIG=openrum-standalone.xml`、`CLICKHOUSE_MAX_THREADS=4`、`OPENRUM_CONSUMER_WORKERS=12`、`OPENRUM_CONSUMER_FLUSH_INTERVAL=50ms`）：

```sh
# 1. 启动单机 All-in-One + ClickHouse standalone 栈
OPENRUM_CLICKHOUSE_CONFIG=openrum-standalone.xml \
docker compose --env-file deploy/compose/.env.example \
  -f deploy/compose/docker-compose.yml up -d --build --wait

# 2. 创建隔离测试项目与凭据（保存在被 Git 忽略的私有目录）
go run ./tests/load/local-fixture .openrum/benchmark-5k

# 3. 执行 5,000 events/s + 10 QPS、持续 300s 的高基数并发压测
WORKLOAD=realistic BATCH_SIZE=50 QUERY_PROFILE=realistic \
PREALLOCATED_VUS=128 MAX_VUS=256 \
OPENRUM_BENCHMARK_API_URL=http://openrum:8080 \
OPENRUM_BENCHMARK_INGEST_URL=http://openrum:8080/ingest/v1/envelope \
node tests/load/run-local.mjs .openrum/benchmark-5k sustained-5k-300s 5000 10 300s

# 4. 压测完成后撤销临时项目与凭据
go run ./tests/load/local-fixture revoke <步骤2输出的测试项目ID>
```
