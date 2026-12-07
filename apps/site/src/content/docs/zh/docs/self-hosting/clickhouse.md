---
title: ClickHouse
description: 运维事件存储、聚合与查询新鲜度。
---

**负责人：** 数据/平台值班 · **主要保护：** Kafka 保留与未提交的 Consumer Offset

## 触发条件与影响

关注 `OpenRUMClickHouseInsertErrors`、`OpenRUMDataFreshnessHigh`、查询高延迟和副本健康。
Kafka 仍有保留余量时 Ingest 可以继续接收；Consumer 插入失败后重试且不提交 Offset，
此时大盘会变旧，并应展示数据延迟提示。

## 安全处置

1. 记录集群健康、副本、磁盘/inode、Merge/Mutation、拒绝查询、Kafka Lag 和首个插入错误。
2. 保护接收耐久性：预计排空时间逼近 Kafka 保留期时降低采样；先暂停昂贵查询，再调整 Consumer。
3. 修复磁盘、网络或副本；重试放大压力时缩容 Consumer，但不得跳过或提交失败 Offset。
4. 事故期间禁止无评审执行 `OPTIMIZE FINAL`、大范围 Mutation、删表、删副本或手工去重。

## 恢复与验证

1. 确认副本活跃、队列排空、磁盘余量安全，且 Canary 插入和查询成功。
2. 先恢复一个 Consumer，再逐步扩容，观察插入错误、P99、Kafka Lag 和新鲜度。
3. 用已知事件 ID 验证从 Kafka 到 `rum_events` 的链路；回放虽有幂等 Token，仍需度量重复。
4. Lag 与新鲜度保持基线 30 分钟且无分区阻塞后关闭事故。

## 只读证据查询

使用只读 ClickHouse 账号运行，并留存事故窗口记录：

```sql
SELECT database, table, is_readonly, absolute_delay, queue_size FROM system.replicas ORDER BY absolute_delay DESC;
SELECT database, table, mutation_id, command, is_done, latest_fail_reason FROM system.mutations WHERE NOT is_done;
SELECT name, path, free_space, total_space FROM system.disks;
SELECT type, event_time, query_id, exception FROM system.query_log WHERE event_time > now() - INTERVAL 15 MINUTE AND type = 'ExceptionWhileProcessing' LIMIT 100;
```

不要把原始事件字段复制到工单。使用已知合成事件 ID、聚合计数和新鲜度时间戳验证恢复。

## 内存压力与慢查询排查

如果控制台查询报 `MEMORY_LIMIT_EXCEEDED`（ClickHouse `code 241`），或在读写并发下宿主机内存持续攀升：

1. 在盲目加内存前，先检查 ClickHouse 内存护栏：限制 `mark_cache_size` 与 `primary_index_cache_size`、将 `uncompressed_cache_size` 设为 `0`、配置 `max_server_memory_usage_to_ram_ratio`（例如 `0.55`），并关闭非必要的高开销 `system.*_log` 表，仅保留带短 TTL 的 `system.query_log`。
2. 不要将 `background_pool_size` 设得低于 `number_of_free_entries_in_pool_to_execute_mutation`（ClickHouse 25.8 默认为 `20`），否则服务会在启动自检阶段报错退出。
3. 使用只读 SQL 定位近 15 分钟扫描量最大的查询与主要内存占用项：

```sql
SELECT
    left(replaceRegexpAll(query, '\\s+', ' '), 100) AS query_prefix,
    count() AS executions,
    round(quantileExact(0.95)(query_duration_ms)) AS p95_ms,
    formatReadableSize(max(read_bytes)) AS max_read_bytes,
    max(read_rows) AS max_read_rows
FROM system.query_log
WHERE type = 'QueryFinish' AND event_time > now() - INTERVAL 15 MINUTE
GROUP BY query_prefix
ORDER BY max(read_bytes) DESC
LIMIT 20;

SELECT metric, formatReadableSize(value) AS size
FROM system.asynchronous_metrics
WHERE metric IN ('MemoryResident', 'MarkCacheBytes', 'PrimaryIndexCacheBytes', 'UncompressedCacheBytes')
ORDER BY metric;
```

## 保留期验证

产品数据保留按行生效：原始事件使用 `raw_expires_at`，产品聚合表使用 `aggregate_expires_at`。用有界的只读查询核对策略生效情况（在 `replicated` 拓扑排查单副本时可改查 `*_local` 表）：

```sql
SELECT project_id, min(raw_expires_at), max(raw_expires_at), count()
FROM rum_events
WHERE timestamp >= now() - INTERVAL 15 MINUTE
GROUP BY project_id
LIMIT 100;

SELECT project_id, min(aggregate_expires_at), max(aggregate_expires_at), count()
FROM project_metrics_1m
WHERE bucket >= now() - INTERVAL 15 MINUTE
GROUP BY project_id
LIMIT 100;
```

日常验证不得执行大范围 `MATERIALIZE TTL`；历史策略由受限维护任务按单项目/单表/单月串行处理，进度通过 `GET /api/v1/admin/maintenance-jobs` 查看。

## 拓扑模式与云托管 ClickHouse

OpenRUM 通过 `CLICKHOUSE_TOPOLOGY`（默认 `auto`）与 `CLICKHOUSE_CLUSTER`（默认 `openrum_cluster`）选择 ClickHouse 表结构：

| 拓扑模式 | 表结构 | 适用场景 |
| --- | --- | --- |
| `replicated` | `Replicated*MergeTree` 的 `*_local` 表 + `Distributed` 表，带 `ON CLUSTER <CLICKHOUSE_CLUSTER>` | 自建多节点 ClickHouse 集群（配备 Keeper/ZooKeeper 与 shard/replica 宏），或升级已存在 `*_local` 表的存量实例 |
| `standalone` | 单层标准表（`ReplacingMergeTree` / `AggregatingMergeTree`，表名直接为 `rum_events` 等），无 `ON CLUSTER`、无需 Keeper | 全新单节点 ClickHouse（不部署 Keeper 或 `remote_servers`） |
| `shared` | 单层云共享存储引擎（`SharedReplacingMergeTree` / `SharedAggregatingMergeTree` / `SharedMergeTree`），无 `ON CLUSTER` 与 `*_local` 转发层 | ClickHouse Cloud 等云托管共享存储 ClickHouse 服务 |
| `auto`（默认） | 在迁移与服务启动时安全自动探测 | 新装与存量升级的默认推荐值 |

`auto` 模式的探测优先级：

1. 若当前库中已存在 `rum_events_local`，强制保持 `replicated`，确保存量单机或集群实例零破坏升级。
2. 否则若 `rum_events` 已存在且非 `Distributed` 表，根据其引擎前缀保持 `shared`（`Shared*`）或 `standalone`。
3. 面对全新空库时：若 `system.clusters` 存在 `CLICKHOUSE_CLUSTER` 则选 `replicated`；否则若 `system.table_engines` 支持 `SharedMergeTree` 则选 `shared`；否则回退 `standalone`。

### 接入 ClickHouse Cloud 或自定义集群名

- **ClickHouse Cloud（`shared`）：** 设置 `CLICKHOUSE_TOPOLOGY=shared`（或保留 `auto`），使用原生 TLS 连接串 `CLICKHOUSE_DSN`（如 `clickhouse://user:password@host:9440/openrum?secure=true`）；若云托管实例限制访问 `system.disks`，将 `OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED=false`（Helm 中为 `config.storagePressure.guardEnabled: false`）。
- **接入已有自定义集群名：** 设置 `CLICKHOUSE_TOPOLOGY=replicated`（或 `auto`）与 `CLICKHOUSE_CLUSTER=<集群名>`（仅限字母、数字与下划线）。
- **不要在存量卷上原地切换拓扑：** 已有 `*_local` + `Distributed` 表的存量库需保持 `replicated`，跨拓扑切换应通过新库或备份恢复完成，不能直接修改旧卷的 `CLICKHOUSE_TOPOLOGY`。
