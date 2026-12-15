---
title: 外部依赖与数据库运维
description: PostgreSQL、ClickHouse、Kafka、Redis 与对象存储的支持版本，以及各自的运维与恢复要点。
---

OpenRUM 将控制面状态与高吞吐遥测数据分开存储。生产部署应使用托管或高可用的依赖服务；Compose 只用于本地评估和单机部署。

## 版本基线

| 依赖 | 支持版本 | 存放内容 | 必需 | 不可用时 |
| --- | --- | --- | --- | --- |
| **PostgreSQL** | `16` | 用户、组织、项目、密钥、Release、Issue 工作流与审计状态 | 是 | 控制面中断：登录、配置和写入失败；SDK 流量可借助缓存的项目密钥授权短暂继续 |
| **ClickHouse** | `25.8` | 原始事件、聚合和磁盘保护探测 | 是 | API、Consumer、Worker 未就绪，积压受 Kafka 保留期限制 |
| **Kafka** | `4.x`（KRaft） | 接收到入库之间的缓冲 | 是 | Ingest 和 Consumer 未就绪，等待确认失败返回 `503` |
| **Redis** | `7.2` | 限流计数、查询缓存、登录节流、接入状态与可选的 Worker 心跳 | 是 | API 和 Ingest 报告未就绪；限流降级为保守的本地兜底 |
| **对象存储** | OSS 或兼容 S3 的服务 | Source Map 和头像 | 可选 | 文件受影响，配置端点后 Worker 就绪检查也可能失败 |

分布式部署需要 Kubernetes `>= 1.28`。升级依赖本身时，请与 OpenRUM 升级分开在不同的维护窗口进行，见[升级](/zh/docs/self-hosting/upgrades/)。PostgreSQL、ClickHouse 和对象存储应作为同一恢复集备份，见[备份与恢复](/zh/docs/self-hosting/backup-restore/)。各存储的容量请按[容量规划](/zh/docs/self-hosting/capacity/)估算。

## 所有事故通用的规则

- 动手之前先记录事故开始时间、告警标签、Helm Revision 或 Compose 版本，以及第一条错误。不要把凭据或事件内容贴进工单。
- 依赖恢复健康前，冻结发布和迁移。
- 不走破坏性捷径：未经评审的恢复方案和事故负责人批准，不得重置 Offset、删除 Topic 或表、Flush 数据库、执行 Down Migration 或降低耐久性设置。
- TCP 能连通不等于恢复。用读写 Canary 证明恢复，再逐步放回流量，观察错误、延迟和积压 30 分钟后再关闭事故。

## ClickHouse

ClickHouse 存放事件，以及分析、会话、Issue、性能和 API 视图背后的聚合数据。Consumer 积压和写入健康决定查询数据的新鲜度。它的主要保护是 Kafka 保留期和未提交的 Consumer Offset：写入失败时 Consumer 会重试，在 ClickHouse 接受之前绝不提交 Kafka 消息。

### 拓扑模式与云托管 ClickHouse

OpenRUM 通过 `CLICKHOUSE_TOPOLOGY`（默认 `auto`）和 `CLICKHOUSE_CLUSTER`（默认 `openrum_cluster`）选择表结构，Helm 中对应 `config.clickhouse.topology` 与 `config.clickhouse.cluster`。

| 拓扑模式 | 表结构 | 适用场景 |
| --- | --- | --- |
| `replicated` | `Replicated*MergeTree` 的 `*_local` 表 + `Distributed` 表，带 `ON CLUSTER <CLICKHOUSE_CLUSTER>` | 配备 Keeper/ZooKeeper 与 shard/replica 宏的自建多节点集群，或已有 `*_local` 表的存量实例 |
| `standalone` | 单层 `ReplacingMergeTree` / `AggregatingMergeTree` 表，无 `ON CLUSTER`、无需 Keeper | 全新单节点服务器 |
| `shared` | 单层 `Shared*MergeTree` 表，无 `ON CLUSTER` 与 `*_local` 层 | ClickHouse Cloud 等云托管共享存储服务 |
| `auto`（默认） | 在迁移和服务启动时安全探测 | 新装与升级的推荐值 |

`auto` 的判断顺序：已有 `rum_events_local` 时保持 `replicated`；`rum_events` 已存在且不是 `Distributed` 表时保持 `shared` 或 `standalone`；空库时若 `system.clusters` 中存在 `CLICKHOUSE_CLUSTER` 则选 `replicated`，支持 `SharedMergeTree` 则选 `shared`，否则选 `standalone`。

- **ClickHouse Cloud：** 保留 `auto` 或设为 `shared`，使用原生 TLS 连接串（`clickhouse://user:password@host:9440/openrum?secure=true`）；如果套餐限制访问 `system.disks`，设置 `OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED=false`（Helm 中为 `config.storagePressure.guardEnabled: false`）。
- **分布式自建集群**：使用支持副本的 ClickHouse，核对 `CLICKHOUSE_CLUSTER`、分片与副本宏、Keeper 或 ZooKeeper。单机的内嵌 Keeper 只有一个副本，Helm 不创建这些服务。
- **不要原地切换拓扑。** 把存量 `replicated` 库迁到 `standalone` 或 `shared`，需要新建数据库或通过备份恢复迁移。

### 事故处置

`OpenRUMClickHouseInsertErrors`、`OpenRUMDataFreshnessHigh`、查询高延迟或副本不健康时告警。

1. 记录副本健康、磁盘与 inode 使用、Merge 和 Mutation、被拒绝的查询、Kafka 积压和第一条写入错误。
2. 保护接收耐久性：预计排空时间接近 Kafka 保留期时降低采样；先暂停昂贵的控制台查询，再调整 Consumer。
3. 修复磁盘、网络或副本。重试放大压力时缩容 Consumer，但绝不跳过或提交失败的 Offset。事故期间不要执行 `OPTIMIZE FINAL`、大范围 Mutation、删表或手工去重。
4. 确认 Canary 写入和查询成功后，先恢复一个 Consumer，再逐步扩容。用事故窗口内的事件 ID 抽样验证从 Kafka 到 `rum_events` 的链路；幂等写入 Token 让回放是安全的，但仍要度量重复。

如果是磁盘本身在写满，请按[数据保留与磁盘管理](/zh/docs/self-hosting/storage-pressure/)处理。Kafka 保留期可能先于恢复到期、副本数据不一致，或修复需要恢复备份或执行 DDL 时，立即升级处理。

```sql title="只读证据"
SELECT database, table, is_readonly, absolute_delay, queue_size FROM system.replicas ORDER BY absolute_delay DESC;
SELECT database, table, mutation_id, command, is_done, latest_fail_reason FROM system.mutations WHERE NOT is_done;
SELECT name, path, free_space, total_space FROM system.disks;
SELECT type, event_time, query_id, exception FROM system.query_log WHERE event_time > now() - INTERVAL 15 MINUTE AND type = 'ExceptionWhileProcessing' LIMIT 100;
```

### 内存压力与慢查询排查

如果控制台页面报 `MEMORY_LIMIT_EXCEEDED`（ClickHouse `code 241`），或读写并发时宿主机内存持续攀升，先检查内存护栏，再考虑加内存：

- 限制 `mark_cache_size` 和 `primary_index_cache_size`，将 `uncompressed_cache_size` 保持为 `0`，并设置 `max_server_memory_usage_to_ram_ratio`（例如 `0.55`）。
- 关闭不需要的高开销 `system.*_log` 表，`system.query_log` 只保留较短的 TTL。
- 不要把 `background_pool_size` 设得低于 `number_of_free_entries_in_pool_to_execute_mutation`（25.8 默认为 `20`），否则服务会在启动自检时退出。

```sql title="近期最重的查询与内存占用"
SELECT
    left(replaceRegexpAll(query, '\\s+', ' '), 100) AS query_prefix,
    count() AS executions,
    round(quantileExact(0.95)(query_duration_ms)) AS p95_ms,
    formatReadableSize(max(read_bytes)) AS max_read_bytes
FROM system.query_log
WHERE type = 'QueryFinish' AND event_time > now() - INTERVAL 15 MINUTE
GROUP BY query_prefix
ORDER BY max(read_bytes) DESC
LIMIT 20;

SELECT metric, formatReadableSize(value) AS size
FROM system.asynchronous_metrics
WHERE metric IN ('MemoryResident', 'MarkCacheBytes', 'PrimaryIndexCacheBytes', 'UncompressedCacheBytes');
```

### 保留期验证

原始事件按 `raw_expires_at` 过期，聚合表按 `aggregate_expires_at` 过期。用有界查询确认策略已作用到新数据（在 `replicated` 拓扑中检查单个副本时改查 `*_local` 表）：

```sql
SELECT project_id, min(raw_expires_at), max(raw_expires_at), count()
FROM rum_events
WHERE timestamp >= now() - INTERVAL 15 MINUTE
GROUP BY project_id
LIMIT 100;
```

不要执行大范围 `MATERIALIZE TTL`。历史保留期由可预览、限速的维护任务按单个项目/表/月份逐步执行；通过 `GET /api/v1/admin/maintenance-jobs` 查看进度，不要用集群级 Mutation 绕过失败的任务。

## PostgreSQL

PostgreSQL 存放控制面。只允许私网访问，启用 TLS、备份和时间点恢复。通过 Readiness 失败、API 5xx、连接耗尽、复制延迟和云服务告警发现问题。

1. 记录主从状态、连接、锁、CPU、磁盘、WAL 与复制延迟，以及近期迁移。
2. 连接耗尽时，减少 API 和 Worker 副本或其并发。
3. 按云服务商流程故障切换。提升副本前先隔离旧主库，新端点可写后再更新 Secret 并滚动服务。绝不提升落后的副本、终止未知事务，或在在线主库上覆盖恢复。
4. 用迁移程序的 `status` 命令检查迁移状态，再验证登录、项目密钥认证、SDK 配置读取和一次可回滚的元数据写入，并确认审计记录已写入。

可能出现脑裂、WAL 丢失、Schema 不一致或怀疑凭据泄露时，立即升级处理。

```sql title="只读证据"
SELECT now(), pg_is_in_recovery();
SELECT state, count(*) FROM pg_stat_activity GROUP BY state;
SELECT application_name, state, sync_state, write_lag, flush_lag, replay_lag FROM pg_stat_replication;
```

## Kafka

`accepted` 大于零才说明 Kafka 已按 `acks=all` 确认。未获确认返回 `503`，硬停止和全无效批次见[上报响应](/zh/docs/reference/ingest-responses/)。保留期要覆盖故障与追赶时间，`config.kafkaRetentionDuration` 用于估算剩余时间，需与 broker 实际配置一致。

`OpenRUMIngestUnavailable` 或 `OpenRUMKafkaLagHigh` 时告警。

1. 记录 Broker 与 Controller 健康、ISR、副本不足的分区和 Topic 磁盘使用。
2. 只有 Consumer 不健康且保留余量充足时，保持 Ingest 开放，并在验证过的范围内扩容 Consumer。Consumer 吞吐受分区数和 ClickHouse 写入压力限制，请按实测积压扩容，而不是按 CPU。
3. Producer 无法获得耐久确认时，通过 SDK 远程配置降低采样，必要时才暂停 Ingest。
4. 绝不删除或重建 Topic、重置 Offset，或为消除告警降低副本数或 min-ISR。重置 Offset 需要评审过的回放窗口、当前 Offset 的备份和事故负责人批准。
5. 确认各分区 leader 和 ISR 恢复，发送并消费探测事件。按相同项目、时间窗和事件标识核对接收、存储、积压、过滤、停用丢弃、重试和死信。死信条数不一定等于事件数。

```sh title="只读证据"
kafka-consumer-groups.sh --bootstrap-server <broker> --group <consumer-group> --describe
kafka-topics.sh --bootstrap-server <broker> --topic rum-events-v1 --describe
```

## Redis

Redis 从来不是事实来源。丢失它只会丢掉计数和缓存，因此不需要备份，也不需要回放。Helm Chart 可以替你运行一个单实例 Redis，也可以使用你自己的，见 [Redis：自带或外部](/zh/docs/self-hosting/helm-configuration/#redis自带或外部)。

- Redis 故障时 API、Ingest 未就绪，Pod 可能摘流。仍到达 Ingest 的请求按进程执行一半额度的[本地限流](/zh/docs/product/rate-limits/)。
- 缓存未命中会提高 ClickHouse 负载；如果成为瓶颈，降低查询并发。
- 通过云服务商故障切换，先滚动一个 API 和 Ingest 副本验证，再滚动其余副本。事故期间不要 Flush 数据库、关闭认证或 TLS，或修改驱逐策略。
- 用带 TTL 的一次性 Key 验证读写，再检查登录节流、项目与 IP 限流和缓存填充。安全兜底失效放行时立即升级处理。

## 对象存储

对象存储是可选的，完整说明见[配置对象存储](/zh/docs/self-hosting/object-storage-setup/)，包括凭据、权限和[故障恢复](/zh/docs/self-hosting/object-storage-setup/#运维与恢复)。其中的对象遵循存储桶自己的生命周期规则，而不是事件保留期。
