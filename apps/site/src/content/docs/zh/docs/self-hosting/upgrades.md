---
title: 升级
description: 安全升级 OpenRUM 服务、Schema 与依赖。
---

## 在控制台查看当前版本

所有已登录用户可在账户菜单中看到当前运行的 Product 版本。实例 Owner / Admin 在 GitHub Releases 发布了更新的 `v*` 标签时，还会在账户菜单和 **系统设置 → 实例概览** 看到温和的升级提示；概览页可跳转到 Release Notes 与本指南。实例不能访问 GitHub 时，用 `OPENRUM_UPDATE_CHECK_ENABLED=false` 关闭检查，见[安全与隐私默认值](/zh/docs/self-hosting/security/privacy/)。

## 兼容性契约

**单机 Docker Compose** 默认在统一的 `openrum` 容器上启用 `OPENRUM_AUTO_MIGRATE=true`。该进程在 `/health/ready` 就绪前完成 PostgreSQL 与 ClickHouse 迁移。按[生产 Docker 运维](/zh/docs/self-hosting/docker-operations/)选择代理模式并定义 `compose` 函数，再核验以下三项。

1. 运行 `compose logs openrum`，确认本次启动记录了 `startup migrations applied`。
2. 在 PostgreSQL 和 ClickHouse 的 `openrum` 数据库中分别运行 `SELECT version, name FROM openrum_schema_migrations ORDER BY version DESC LIMIT 1`，将结果与目标版本各自的最新迁移比对。
3. 从部署的 HTTPS 入口请求 `GET /health/ready`，确认返回 `200`。

**Kubernetes / Helm** 将 API、Ingest、Consumer、Worker 和 Web 拆分部署。Helm 的 `pre-install,pre-upgrade` Job 在各应用 Pod 滚动前执行迁移，工作负载保持 `OPENRUM_AUTO_MIGRATE=false`。迁移失败时先检查 Job 日志。

常规 Release 的迁移必须 Expand First：只增加列或表，Reader 同时兼容 N-1 与 N，破坏性清理至少延后一个 Release。

无论是迁移 Job 还是 `OPENRUM_AUTO_MIGRATE`，均保证幂等，并在同一把 PostgreSQL 咨询锁（Advisory Lock）内串行执行 PostgreSQL 与 ClickHouse DDL；迁移失败会中止发布，避免下游服务带着不兼容 Schema 启动。镜像必须提供 `/bin/sh`，五秒 `preStop` 用于端点摘除和在途请求排空。

## N-1 到 N

以下步骤适用于 Kubernetes / Helm。单机 Compose 的操作步骤见[生产 Docker 运维](/zh/docs/self-hosting/docker-operations/#升级)。

1. 确认 PostgreSQL/ClickHouse 备份、Kafka Lag、Ingest 接收和查询新鲜度健康。
2. 阅读目标版本发布说明里的升级步骤和行为变化，再用已发布的 Chart 渲染准确的生产 Values：`helm template openrum oci://ghcr.io/open-rum/charts/openrum --version X.Y.Z -f values.production.yaml`。
3. 执行（始终固定 `--version`；本地检出的 `deploy/helm/openrum` 只用于开发）：

```sh
helm upgrade openrum oci://ghcr.io/open-rum/charts/openrum --version X.Y.Z --namespace openrum --atomic --wait --timeout 15m -f values.production.yaml
```

4. 确认迁移 Job 完成、所有 Deployment 可用、Kafka Lag 恢复基线且 `helm test openrum --namespace openrum` 成功。
5. 全程保留 SDK 接收探测；接收下降或 P99 超预算时中止。

## 跨多版本升级与依赖兼容

- **谨慎跨版本跳跃。** OpenRUM 的滚动兼容契约覆盖 `N-1 → N`。跨越多个小版本或大版本时，请逐一阅读所有中间版本的发布说明，确认是否存在破坏性变更、配置项更名（例如 `config.redisAddress` → `redis.external.address`）或新增物化视图。如任一中间版本声明了非兼容迁移或配置移除，应分步升级而非一步跨越。
- **升级应用前核对依赖基线。** 确认集群与数据存储仍满足目标版本支持的基线：Kubernetes `>= 1.28`、PostgreSQL `16`、ClickHouse `25.8`（支持单节点 `standalone`、ClickHouse Cloud `shared` 或带 Keeper/ZooKeeper 的 `replicated` 集群，见 [ClickHouse 拓扑模式](/zh/docs/self-hosting/clickhouse/#拓扑模式与云托管-clickhouse)）、Kafka `4.x`（KRaft）与 Redis `7.2`。外部数据存储的升级应安排在与 OpenRUM 应用升级独立的维护窗口中，便于隔离回归问题。
- **单机 Docker 升级**需要停机维护窗口，操作步骤见[生产 Docker 运维](/zh/docs/self-hosting/docker-operations/#升级)。

## 物化视图迁移与历史数据回填

部分版本会新增 ClickHouse 物化视图和汇总表（例如 `performance_metrics_1m`、`session_metrics_1h`），让高频控制台查询不再直接扫描原始 `rum_events`。升级存量实例时需注意以下四点：

1. **必须先完成迁移，再对外提供新版 API**：Helm 通过 `pre-upgrade` Job 保证顺序。单机 Compose 由统一的 `openrum` 容器在就绪前完成迁移，按[兼容性契约](#兼容性契约)核验。关闭自动迁移的自定义部署需先运行 `/app/migrate up all` 再启动新版服务。
2. **新建物化视图只捕获增量写入**：ClickHouse 不会自动把 `rum_events`（`replicated` 模式下为 `rum_events_local`）中已有历史数据回填到新汇总表。升级刚完成时，受影响页面（如 **Performance** 或 **Sessions**）在升级时间点之前的历史窗口会显示为空，升级后的新流量会正常进入图表和列表。
3. **如需历史数据连续，按时间窗分批回填**：先确认 ClickHouse 磁盘余量充足（新增汇总表通常会带来相对存量原始事件约 30%–40% 的额外占用），确认迁移已生效后，再按天或按小时分批执行一次性 `INSERT INTO <rollup> SELECT ... FROM rum_events WHERE timestamp >= ... AND timestamp < ...`（`replicated` 模式下在各分片改用 `*_local` 表名），避免单次大查询打满内存；`SELECT` 中保留 `max(aggregate_expires_at)` 以沿用各项目现有的聚合保留策略。
4. **ClickHouse 服务端配置变更需重启生效**：如果目标版本同时更新了 ClickHouse 服务端配置（例如 `openrum-cluster.xml` 或 `openrum-standalone.xml` 中的内存护栏与系统日志开关），请在维护窗口重启 ClickHouse 节点使其生效。

## 应用回滚

只有目标应用版本明确兼容已应用 Schema 时，才能执行
`helm rollback openrum <revision> --namespace openrum --wait`。Helm 回滚绝不执行数据库 Down Migration。

不要自动逆转迁移；新 Writer 或已存数据可能依赖扩展后的 Schema。不向后兼容的迁移必须使用单独评审的
维护方案、备份检查点和数据丢失评估。

## 迁移失败恢复

- 保留 Job 日志和迁移表状态。
- 优先修复后向前执行；Lock 与版本行会避免重复应用。
- 只有停止全部 Writer 并确认恢复点目标后才能恢复备份；重新开放 Ingest 前核对 Kafka Offset。
