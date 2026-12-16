---
title: 备份与恢复
description: 保护控制面状态、事件和可选 Source Map Artifact。
---

以下内容作为同一套恢复集合备份：

- **PostgreSQL**，即控制面：用户、组织、项目、Project Key、各项设置、告警规则和访问令牌。
- **运行时密钥**：单机为 `.env.production`，Kubernetes 为对应的 Secret。其中包含数据库密码和 `OPENRUM_MASTER_KEY`，缺少主密钥时，恢复后无法解密控制台托管的凭据。
- **ClickHouse**：事件与汇总表。
- **对象存储**（可选）：Source Map Artifact 与用户头像。OpenRUM 的备份不会复制存储桶内容，请使用服务商的版本控制或复制功能保护存储桶。

单机完整备份还包含 Kafka 和 Redis 卷。恢复点能否覆盖待消费事件，取决于 Kafka 日志是否写入备份卷。

<span id="单机-docker" aria-hidden="true"></span>

## 单机部署

以下命令均在包含 `production.compose.yml` 的目录执行。先在当前 shell 中按实际 TLS 入口定义 `compose` 函数。

内置 Caddy：

```sh
compose() {
  docker compose --env-file .env.production -f production.compose.yml "$@"
}
```

外置反向代理：

```sh
compose() {
  docker compose --env-file .env.production -f production.compose.yml \
    -f production.external-proxy.yml "$@"
}
```

### 每日备份 PostgreSQL

每天在线导出一次控制面，文件小、几秒即可完成，也不需要停服。在宿主机上保存以下脚本，并把 `cd /opt/openrum` 改为你的部署目录。`-f` 参数与启动服务时保持一致；外置反代模式需要再加 `-f production.external-proxy.yml`。

```sh title="/usr/local/bin/openrum-pg-backup"
#!/bin/sh
# 在线导出 OpenRUM 的 PostgreSQL 控制面，保留最近 7 天。
set -eu
cd /opt/openrum
mkdir -p -m 700 backups/pg
umask 077
file="backups/pg/openrum-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose --env-file .env.production -f production.compose.yml \
  exec -T postgres sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$file.tmp"
mv "$file.tmp" "$file"
find backups/pg -name 'openrum-*.dump*' -mtime +7 -delete
```

设置可执行权限，并在每天凌晨 03:30 运行：

```sh
chmod 700 /usr/local/bin/openrum-pg-backup
echo '30 3 * * * root /usr/local/bin/openrum-pg-backup' > /etc/cron.d/openrum-pg-backup
```

每个导出文件的权限为 `600`，超过 7 天的文件会被自动删除。请定期把导出文件复制到其他机器或对象存储。仅有导出文件无法解密控制台中保存的凭据，还需要原来的主密钥。建议将 `.env.production` 加密后单独保存在另一台机器上。导出文件不包含事件数据；ClickHouse 和 Kafka 数据请使用[全量离线备份](#全量离线备份与校验)。

### 全量离线备份与校验

`backup-production.sh` 会停掉整套服务，归档 PostgreSQL、ClickHouse 数据与日志、Kafka 和 Redis 卷，使用内置 Caddy 时还包括其数据和配置卷。重启服务后再校验 Kafka 归档并生成 `SHA256SUMS`。自定义卷和绑定挂载另行备份。

安排停机窗口，在备份磁盘上指定尚不存在的绝对路径。备份和恢复都需要可信的 `alpine:3.24`。支持本地复用的脚本仅在缺少镜像时拉取，离线环境请提前导入同一 Docker 上下文。v0.4.1 的脚本即使已有镜像也会拉取，需要能访问仓库或镜像代理。

1. **确认 Kafka 的写入位置。** 事件分区应位于当前项目的 Kafka 卷内，默认卷名是 `openrum-production_kafka-data`。比较该卷的挂载点与 Broker 输出的 `logDir`：

   ```sh
   docker inspect --format '{{range .Mounts}}{{println .Name .Destination}}{{end}}' "$(compose ps -q kafka)"
   compose exec -T kafka /opt/kafka/bin/kafka-log-dirs.sh \
     --bootstrap-server kafka:19092 --describe --topic-list rum-events-v1
   ```

   如果日志目录在卷外（Kafka 持久化修复之前的版本），先在代理或防火墙暂停外部写入，保持 `openrum` 和 Kafka 运行，反复执行以下命令，直到 `rum-events-v1` 所有分区的 `LAG` 均为 `0`。否则容器内的积压不会进入备份。

   ```sh
   compose exec -T kafka /opt/kafka/bin/kafka-consumer-groups.sh \
     --bootstrap-server kafka:19092 --group openrum-consumer-v1 --describe
   ```

2. **执行备份。** Kafka 日志在卷外时，须先按上一步停写并清空积压。仅在脚本支持时追加 `--allow-ephemeral-kafka`，归档不含卷外日志。以下为内置 Caddy 示例。

   ```sh
   backup_dir="/mnt/openrum-backups/openrum-$(date -u +%Y%m%dT%H%M%SZ)"
   bash ./backup-production.sh "$backup_dir"
   ```

   外置反向代理加上 `--proxy external`，脚本会按外置反代配置停启服务，并跳过内置 Caddy 的卷。代理配置与 TLS 密钥需另行备份。

   ```sh
   bash ./backup-production.sh --proxy external "$backup_dir"
   ```

3. **校验归档。** 先核对校验和，再确认 Kafka 归档包含 `meta.properties`、KRaft 元数据和事件分区：

   ```sh
   (cd "$backup_dir" && sha256sum -c SHA256SUMS)
   tar -tzf "$backup_dir/kafka-data.tgz" | awk '
     $0 == "./meta.properties" { meta = 1 }
     $0 == "./__cluster_metadata-0/" { cluster = 1 }
     /^\.\/rum-events-v1-[0-9]+\/$/ { partition = 1 }
     END { exit !(meta && cluster && partition) }
   '
   ```

   `SHA256SUMS` 只能证明归档完整。Kafka 日志写在卷外的实例，其备份无法通过 Kafka 检查；只有停流并确认消费 lag 为零后，才能把它作为恢复点。

4. **异机保存。** 加密备份目录和 `.env.production`，复制到其他机器，并定期演练恢复。恢复点取决于上次验证过的备份。

如果部署包中的脚本只接受备份目录，则会固定使用 `production.compose.yml` 并归档 Caddy 卷。此时外置反代实例应先停流并等消费 lag 清零，执行 `compose stop`，对存放 Docker 数据卷的全部磁盘做快照，再执行 `compose up -d --wait`；恢复时在干净主机上还原同一组快照。

### 在替换服务器上恢复

1. **准备空服务器。** 安装 Docker 与 Compose，解压生成备份时使用的**同版本部署包**（或检出相应源码标签并进入 `deploy/compose/`）。恢复原 `.env.production`，权限设为 `600`。保留原项目名、主密钥和 ClickHouse 配置，**不要运行 `init.sh` 或提前启动容器**。目标项目已有容器或卷时，恢复脚本会停止。

   按原代理模式定义 `compose` 函数，拉取或构建 `OPENRUM_IMAGE` 指定的镜像。按[备份要求](#全量离线备份与校验)准备 `alpine:3.24`。

2. **恢复归档。** 将解密后的备份目录复制到该主机，并指定原部署的代理模式：

   ```sh
   bash ./restore-production.sh --proxy caddy /mnt/openrum-backups/openrum-YYYYMMDDTHHMMSSZ
   ```

   外置反代归档可使用 `--proxy external`，也可以在恢复的 `.env.production` 中设置 `OPENRUM_PROXY`，然后只传入备份目录。脚本检查配置和 `SHA256SUMS`。恢复时还会核对 `MANIFEST` 中记录的 `OPENRUM_INSTALL_ID` 和 `CLICKHOUSE_LAYOUT`。旧备份缺少这些字段时，请自行核实原配置。如果上次恢复中途失败，请先调查，再在干净主机上重试。脚本不会替你删除残留数据。

3. **启动、验证，再切换流量。**

   ```sh
   compose up -d --wait
   compose ps -a
   ```

   确认全部核心服务为 `healthy`，检查公网 HTTPS 与 `/health/ready`，再验证管理员登录、项目设置、一条历史事件和一条新上报事件，并观察 Kafka 积压逐步清空。记录恢复点和丢失的事件后，再切换真实流量。

需要在同一台主机上把控制面回退到某次每日导出时，停止 `openrum`、重建数据库并导入导出文件。第二条命令会**删除**当前 PostgreSQL 数据库；ClickHouse 中的事件保持不变，导出之后的控制面改动会丢失。

```sh
compose stop openrum
compose exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error' < backups/pg/openrum-YYYYMMDDTHHMMSSZ.dump
compose up -d --wait
```

<span id="kubernetes-与集群" aria-hidden="true"></span>

## 分布式部署

在 Kubernetes 上，PostgreSQL、ClickHouse 和 Kafka 由外部提供。Redis 默认随 Chart 部署，也可外置。Chart 不负责备份这些服务，请使用服务商的备份能力或下方工具。

### 恢复目标

- **PostgreSQL（控制面）：** 目标 RPO 为 15 分钟、RTO 为 60 分钟。托管 PostgreSQL 启用自动物理备份与连续日志/PITR（跨可用区存储、加密、删除保护且至少保留 14 天）；自建 PostgreSQL 使用 pgBackRest（每周全量、每日差异、持续 WAL 归档到私有加密对象存储）。`pg_dump --format=custom` 逻辑备份只作为可移植性补充校验，不替代主 PITR 机制。
- **ClickHouse（遥测事件与汇总表）：** 按数据保留窗口配置定期备份——托管实例启用定期快照，自建集群使用 ClickHouse 原生 `BACKUP DATABASE openrum TO ...` 或 `clickhouse-backup` 归档至私有加密对象存储，并将集群配置（`openrum_cluster` 宏与 Keeper/ZooKeeper 元数据）纳入版本控制。
- **对象存储（可选）：** 为存放 Source Map Artifact 与用户头像的 Bucket 开启版本控制及跨区域/定时复制。
- **密钥与主密钥：** 将 `OPENRUM_MASTER_KEY`（及 `OPENRUM_MASTER_KEY_ID`）与 PostgreSQL 分开备份到加密密钥库中。缺少主密钥时，恢复 PostgreSQL 后将无法解密控制台托管的通知渠道、对象存储、SMTP 和外部认证凭据。
- 最新成功备份或 WAL 归档超过 RPO 时立即告警；至少每季度以及大版本升级或破坏性迁移前执行一次恢复演练。

### PostgreSQL 恢复演练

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

### ClickHouse 备份与恢复

1. **创建一致备份：** 托管 ClickHouse 开启定时磁盘/集群快照；自建集群使用原生 `BACKUP DATABASE openrum TO S3(...)`（或 `clickhouse-backup`）写入私有加密桶，覆盖 `rum_events_local`、所有 `*_local` 汇总表以及 `openrum_schema_migrations`。
2. **先恢复到隔离集群或库：** 在执行 `RESTORE DATABASE openrum FROM ...` 或挂载快照前，仅复制拓扑需先确认 `openrum_cluster` 定义、分片/副本宏与 Keeper/ZooKeeper 健康。
3. **切流前校验 Schema 与查询健康：** 运行 `/app/migrate status clickhouse`，核对 `rum_events` 及汇总表（`project_metrics_1m`、`performance_metrics_1m`、`session_metrics_1h`、`issue_metrics_5m`、`api_metrics_1m`）行数，并在控制台验证近期查询。
4. **与 PostgreSQL 和 Kafka 对齐：** 将 ClickHouse 恢复点与 PostgreSQL 对齐，确认两侧存储均已可写后再恢复 Ingest/Consumer 流量并观察消费延迟。

## 项目删除契约

`DELETE /api/v1/projects/{projectId}` 仅 Owner 可调用且受 CSRF 保护。它会原子地把项目标记为 `deleting`、撤销写入 Key、从 Console/查询 API 隐藏、排队清理并记录 `project.deletion_requested` 审计。

Worker 删除 ClickHouse 中项目在所有本地事件/聚合/映射表的行，验证为零后删除对象存储中的全部 Source Map 对象，再清理 PostgreSQL 子元数据并记录 `project.deletion_completed`。任务幂等并退避重试；一分钟空观察窗口会捕获首次清理后到达的 Kafka 或 Distributed Table 数据（有迟到数据会重置窗口并继续清理），清理期限为 24 小时。

任务处于 `failed`、超过 `deadline_at` 或持续 `running` 15 分钟时必须告警。不得手工标记完成；保留不含遥测的项目 Tombstone 与删除审计，防止误复用与已删除项目混淆。
