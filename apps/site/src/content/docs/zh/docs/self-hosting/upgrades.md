---
title: 升级
description: 安全升级 OpenRUM 服务、Schema 与依赖。
---

先确认 OpenRUM 是怎么部署的，再看对应的一节。单机部署可在宿主机上执行一条命令升级。分布式部署需先确认数据库已有备份，再执行 `helm upgrade`。

<span id="单机-docker-compose" aria-hidden="true"></span>

## 单机部署（Docker Compose）

1. **查看是否有新版本。** 有新版本时，控制台的 **系统设置 → 实例概览** 会显示提示，并附带发布说明和需要执行的命令。
2. **在宿主机上执行升级**，工作目录是部署目录（即 `.env.production` 所在的目录）：

   ```sh
   ./upgrade.sh --to {versions.openrum}
   ```

   脚本会先检查当前版本能否直接升级到目标版本、`.env.production` 是否包含新版本需要的全部配置，然后在线备份 PostgreSQL、替换部署文件、只修改 `.env.production` 中的 `OPENRUM_IMAGE`、启动新版本，最后确认新版本健康且版本号正确。任何一项检查未通过，脚本都会在改动部署之前停止。

3. **0.3.1 及更早版本的部署**还没有 `upgrade.sh`。在部署目录执行一次以下命令：它会下载新版本、校验 SHA-256、解压，再用新版本的脚本升级当前部署目录；任何一步失败都会立即停止。

   ```sh
   curl -fsSL -O https://github.com/open-rum/openrum/releases/download/v{versions.openrum}/openrum-compose-{versions.openrum}.tar.gz \
     -O https://github.com/open-rum/openrum/releases/download/v{versions.openrum}/SHA256SUMS && \
     awk '$2 == "openrum-compose-{versions.openrum}.tar.gz"' SHA256SUMS | sha256sum -c - && \
     tar -xzf openrum-compose-{versions.openrum}.tar.gz && \
     ./openrum-compose-{versions.openrum}/upgrade.sh --install-dir "$PWD"
   ```

加 `--check` 只运行检查，不拉取镜像，也不做任何改动。默认的备份是在 OpenRUM 继续运行时导出的 PostgreSQL 数据，包含用户、项目、Key、各项设置和告警规则，不包含事件数据。加 `--backup-mode full` 会先停止服务并完整备份所有数据卷。全部参数、手动升级步骤和源码构建见[生产 Docker 运维](/zh/docs/self-hosting/docker-operations/#升级)。

<span id="kubernetes--helm" aria-hidden="true"></span>

## 分布式部署（Kubernetes + Helm）

在 Kubernetes 上，OpenRUM 的数据保存在 Chart 之外的 PostgreSQL、ClickHouse、Kafka 和 Redis 中，通常是云厂商的托管服务。Chart 不负责备份这些数据。

1. **确认 PostgreSQL 和 ClickHouse 有最近的备份或快照**，例如云厂商当天的自动快照。见[备份与恢复](/zh/docs/self-hosting/backup-restore/)。
2. **阅读目标版本的发布说明**，再确认现有 Values 能用新版本正常渲染：

   ```sh
   helm template openrum oci://ghcr.io/open-rum/charts/openrum --version {versions.openrum} -f values.production.yaml >/dev/null
   ```

3. **执行升级。** 务必写明版本号；本地检出的 `deploy/helm/openrum` 只用于开发。

   ```sh
   helm upgrade openrum oci://ghcr.io/open-rum/charts/openrum --version {versions.openrum} \
     --namespace openrum --atomic --wait --timeout 15m -f values.production.yaml
   ```

4. **核对结果。** `helm upgrade` 结束时没有 Hook 报错，所有 Deployment 均可用，`helm test openrum --namespace openrum` 通过，控制台显示新版本号，并能看到新上报的事件。迁移 Job 成功后会被 Helm 立即删除，找不到它是正常的；只有失败的 Job 会保留下来供 `kubectl logs` 排查。

## 跨版本升级

- 阅读当前版本与目标版本之间**每一个**版本的发布说明。说明中会列出改名的配置、升级前后需要做的操作，以及不能跳过的版本。跨多个版本时，也可以让你的 AI Agent（如 Claude Code、Cursor、Codex）阅读 [GitHub Releases](https://github.com/open-rum/openrum/releases) 中两个版本之间的发布说明，帮你汇总需要改名的配置、升级前后的手工步骤以及不能跳过的版本。
- 新版本可以声明能直接升级的最低版本。单机部署中，当前版本过旧时 `upgrade.sh` 会停止，并指出需要先升级到哪个版本；Kubernetes 上，发布说明要求时请逐个版本升级。
- PostgreSQL、ClickHouse、Kafka、Redis 自身的大版本升级，请与 OpenRUM 升级分开、放在不同的维护窗口进行，便于判断问题来源。支持的版本：Kubernetes `>= 1.28`、PostgreSQL `16`、ClickHouse `25.8`（见 [ClickHouse 拓扑](/zh/docs/self-hosting/dependencies/#拓扑模式与云托管-clickhouse)）、Kafka `4.x`（KRaft）和 Redis `7.2`。

## 升级失败与回滚

数据库迁移只会向前执行。没有命令会自动撤销迁移，换回旧镜像也不会把数据库结构改回去。

**单机部署（Docker Compose）**

- 检查未通过时，部署没有任何改动。按提示处理后，重新执行同一条命令即可。
- 新版本无法启动或未通过验收时，先查看 `docker compose logs openrum`。排除原因后重新执行同一条命令，脚本会继续上次未完成的升级，不会再备份一次。
- 需要回到旧版本时，执行 `./upgrade.sh --rollback`。它会先校验升级前的备份，备份缺失或损坏时直接拒绝，不改动任何文件；校验通过后还原升级前的部署文件和 `.env.production`，并打印恢复备份的命令。请自行执行这些命令；它们会替换当前数据库。

**分布式部署（Kubernetes + Helm）**

- 升级失败时，`--atomic` 会把 Chart 退回上一个版本，但已经执行的迁移会保留。
- 只有发布说明写明旧版本兼容新的数据库结构时，才执行 `helm rollback openrum <revision> --namespace openrum --wait`。
- 其他情况请修复问题后重新升级，或恢复升级前的数据库备份。恢复前先停止所有写入 OpenRUM 的服务，并保留迁移 Job 的日志。

## 进阶说明：迁移机制与物化视图回填

### 版本检查

所有已登录用户都可以在账户菜单中看到当前运行的版本。GitHub Releases 发布了更新的 `v*` 版本时，实例 Owner 和 Admin 还会在账户菜单和 **系统设置 → 实例概览** 中看到提示。实例不能访问 GitHub 时，设置 `OPENRUM_UPDATE_CHECK_ENABLED=false` 关闭检查，见[安全与隐私默认值](/zh/docs/self-hosting/security/privacy/)。

### 迁移如何执行

- **单机部署：** `openrum` 容器设置了 `OPENRUM_AUTO_MIGRATE=true`，在 `/health/ready` 就绪之前完成 PostgreSQL 与 ClickHouse 迁移，因此一次 `docker compose up -d --wait` 即可完成升级。日志中会出现 `startup migrations applied`。
- **分布式部署：** `pre-install,pre-upgrade` Job 在应用 Pod 滚动之前执行迁移，各工作负载保持 `OPENRUM_AUTO_MIGRATE=false`。Job 的 `hook-succeeded` 删除策略会在它成功后立即删除它；失败的 Job 会保留到下一次安装或升级，可用 `kubectl -n openrum logs -l app.kubernetes.io/component=migration --tail=-1` 读取日志，成功的运行请用下面的查询核对。
- 两种方式都可以重复执行，并共用一把 PostgreSQL 咨询锁（Advisory Lock），不会有两个进程同时迁移。迁移失败时升级会停止，新版本不会对外提供服务。
- 查看已执行的迁移：分别在 PostgreSQL 和 ClickHouse 的 `openrum` 数据库中执行 `SELECT version, name FROM openrum_schema_migrations ORDER BY version DESC LIMIT 1`，与目标版本中对应数据库的最新迁移比较。
- 常规版本只新增表和列，旧版本和新版本都能读取迁移后的结构。删除旧结构至少再推迟一个版本。
- 在 Kubernetes 上，每个 Deployment 会等新 Pod 就绪五秒后才停止旧 Pod。五秒的 `preStop` 延迟（镜像必须提供 `/bin/sh`）让正在停止的 Pod 处理完手上的请求。

### 物化视图迁移与历史数据回填

部分版本会新增 ClickHouse 物化视图和汇总表（例如 `performance_metrics_1m`、`session_metrics_1h`），让控制台页面不再直接读取原始的 `rum_events`。

1. **物化视图只处理新写入的事件。** ClickHouse 不会用 `rum_events`（`replicated` 拓扑下为 `rum_events_local`）中已有的数据填充新的汇总表。刚升级后，**性能**、**会话**等页面在升级之前的时间段可能没有数据。
2. **需要这段历史时，按小时间段分批回填。** 先确认 ClickHouse 剩余磁盘空间（新汇总表通常会增加相当于已保留原始事件 30–40% 的空间），再按天或按小时执行 `INSERT INTO <汇总表> SELECT ... FROM rum_events WHERE timestamp >= ... AND timestamp < ...`（`replicated` 拓扑下在每个分片上写入 `*_local` 表），避免单条查询内存不足。`SELECT` 中保留 `max(aggregate_expires_at)`，各项目的数据保留策略才会继续生效。
3. **ClickHouse 服务端配置变化后需要重启。** 新版本修改了 `openrum-cluster.xml` 或 `openrum-standalone.xml` 时，ClickHouse 需要重启才能生效。`upgrade.sh` 会自动重建 `clickhouse` 容器；其他部署方式请在升级时手动重启。
4. **自定义部署**如果关闭了自动迁移，必须在启动新版本前执行 `/app/migrate up all`。
