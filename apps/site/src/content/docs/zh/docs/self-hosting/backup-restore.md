---
title: 备份与恢复
description: 保护控制面状态、事件和可选 Source Map Artifact。
---

将 **PostgreSQL**、**ClickHouse**、**运行时密钥**（启用控制台托管密钥时包含 `OPENRUM_MASTER_KEY`）以及可选的**对象存储桶**作为同一套恢复集合进行备份。Kafka 与 Redis 属于缓冲与缓存，不通过备份恢复。

> 使用单机 Docker 生产部署？请直接使用内置的离线备份与恢复脚本（`deploy/compose/backup-production.sh` 与 `deploy/compose/restore-production.sh`），详见[生产 Docker 运维](/zh/docs/self-hosting/docker-operations/#一致性备份)。

## 恢复目标

- **PostgreSQL（控制面）：** 目标 RPO 为 15 分钟、RTO 为 60 分钟。托管 PostgreSQL 启用自动物理备份与连续日志/PITR（跨可用区存储、加密、删除保护且至少保留 14 天）；自建 PostgreSQL 使用 pgBackRest（每周全量、每日差异、持续 WAL 归档到私有加密对象存储）。`pg_dump --format=custom` 逻辑备份只作为可移植性补充校验，不替代主 PITR 机制。
- **ClickHouse（遥测事件与汇总表）：** 按数据保留窗口配置定期备份——托管实例启用定期快照，自建集群使用 ClickHouse 原生 `BACKUP DATABASE openrum TO ...` 或 `clickhouse-backup` 归档至私有加密对象存储，并将集群配置（`openrum_cluster` 宏与 Keeper/ZooKeeper 元数据）纳入版本控制。
- **对象存储（可选）：** 为存放 Source Map Artifact 与用户头像的 Bucket 开启版本控制及跨区域/定时复制；OpenRUM 备份脚本不会复制外部对象存储桶内容。
- **密钥与主密钥：** 将 `OPENRUM_MASTER_KEY`（及 `OPENRUM_MASTER_KEY_ID`）与 PostgreSQL 分开备份到加密密钥库中。缺少主密钥时，恢复 PostgreSQL 后将无法解密控制台托管的通知渠道、对象存储、SMTP 和外部认证凭据。
- 最新成功备份或 WAL 归档超过 RPO 时立即告警；至少每季度以及大版本升级或破坏性迁移前执行一次恢复演练。

## PostgreSQL 恢复演练

1. 记录恢复时间点；真实恢复时停止所有 OpenRUM 写入服务，并将原数据库以只读方式保留。
2. 恢复到全新的数据库/实例，验证期间绝不覆盖源数据库。
3. 初始阶段暂不执行新迁移；核对 `openrum_schema_migrations`、行数与约束，再对恢复库运行 `/app/migrate status all`。
4. 验证 Owner 登录、组织/项目访问、有效 Key Hash、加密凭据解密（通知渠道、对象存储、SMTP、外部认证）以及一次可回滚的元数据写入，确认审计历史早于恢复点。
5. 先将一个 Canary API 副本指向恢复库，再通过 Kubernetes Secret 和滚动更新切流；保留隔离后的旧主库直到回滚窗口结束。
6. 记录实际达成的 RPO/RTO、缺失事务与证据；PostgreSQL 能启动并不代表恢复完成。

面向隔离数据库的逻辑演练示例：

```bash
pg_dump --format=custom --dbname=<source-dsn> --file=<encrypted-drill.dump>
createdb <new-drill-database>
pg_restore --exit-on-error --single-transaction --dbname=<new-drill-dsn> <encrypted-drill.dump>
psql <new-drill-dsn> -c 'SELECT version, applied_at FROM openrum_schema_migrations ORDER BY version'
```

## ClickHouse 备份与恢复

1. **创建一致备份：** 托管 ClickHouse 开启定时磁盘/集群快照；自建集群使用原生 `BACKUP DATABASE openrum TO S3(...)`（或 `clickhouse-backup`）写入私有加密桶，覆盖 `rum_events_local`、所有 `*_local` 汇总表以及 `openrum_schema_migrations`。
2. **先恢复到隔离集群或库：** 在执行 `RESTORE DATABASE openrum FROM ...` 或挂载快照前，先确认 `openrum_cluster` 定义、分片/副本宏与 Keeper/ZooKeeper 健康。
3. **切流前校验 Schema 与查询健康：** 运行 `/app/migrate status clickhouse`，核对 `rum_events` 及汇总表（`project_metrics_1m`、`performance_metrics_1m`、`session_metrics_1h`、`issue_metrics_5m`、`api_metrics_1m`）行数，并在控制台验证近期查询。
4. **与 PostgreSQL 和 Kafka 对齐：** 将 ClickHouse 恢复点与 PostgreSQL 对齐，确认两侧存储均已可写后再恢复 Ingest/Consumer 流量并观察消费延迟。

## 项目删除契约

`DELETE /api/v1/projects/{projectId}` 仅 Owner 可调用且受 CSRF 保护。它会原子地把项目标记为 `deleting`、撤销写入 Key、从 Console/查询 API 隐藏、排队清理并记录 `project.deletion_requested` 审计。

Worker 删除 ClickHouse 中项目在所有本地事件/聚合/映射表的行，验证为零后删除对象存储中的全部 Source Map 对象，再清理 PostgreSQL 子元数据并记录 `project.deletion_completed`。任务幂等并退避重试；一分钟空观察窗口会捕获首次清理后到达的 Kafka 或 Distributed Table 数据（有迟到数据会重置窗口并继续清理），清理期限为 24 小时。

任务处于 `failed`、超过 `deadline_at` 或持续 `running` 15 分钟时必须告警。不得手工标记完成；保留不含遥测的项目 Tombstone 与删除审计，防止误复用与已删除项目混淆。
