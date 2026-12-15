---
title: 升级
description: 安全升级 OpenRUM 服务、Schema 与依赖。
---

先阅读当前版本到目标版本之间的[发布说明](https://github.com/open-rum/openrum/releases)，核对必经版本和配置变更。以下示例目标为 `{versions.openrum}`。如需中间版本，统一替换目标版本号。安排维护窗口，先验证[备份可恢复](/zh/docs/self-hosting/backup-restore/)。

<span id="单机-docker-compose" aria-hidden="true"></span>

## 单机部署（Docker Compose）

进入**当前实例的部署目录**（含 `.env.production` 和 `upgrade.sh`）。加密异机备份原配置和主密钥，保留原镜像标签、项目名和 ClickHouse 配置。不要重跑 `init.sh`。外置反代或本机 HTTPS 请加 `--proxy external`。

```sh wrap
./upgrade.sh --to {versions.openrum}
```

**确认前**，核对源版本、目标版本、Compose 文件和备份路径。默认在线备份 PostgreSQL，不含事件。要归档指定数据卷，加 `--backup-mode full`，备份期间会停机。两种方式在启动和迁移时都可能中断服务。另存环境文件、外置代理证书和对象存储。Kafka 日志在卷外时，先暂停写入、确认各分区积压清零，再加 `--ingress-paused`。详见[备份范围](/zh/docs/self-hosting/backup-restore/#全量离线备份与校验)。

**升级后**，确认脚本报告目标版本健康，再从外部验证 HTTPS、登录、托管凭据和新事件。脚本启动后才检查容器就绪状态、版本和 Kafka 日志目录。宿主机探测失败只告警，外置反代模式仅探测本机端口。

只看计划可运行 `./upgrade.sh --to {versions.openrum} --check`，保留相同参数。脚本会下载并校验目标包、加锁，在 `.upgrade/` 下写入文件和日志，不拉取镜像、备份、替换部署文件或重启。相同版本会提前退出。参见[主密钥核对与升级参数](/zh/docs/self-hosting/docker-operations/#升级)及[源码手动升级](/zh/docs/self-hosting/docker-operations/#手动升级)。

<span id="kubernetes--helm" aria-hidden="true"></span>

## 分布式部署（Kubernetes + Helm）

核对集群、命名空间和 Release 名。PostgreSQL、ClickHouse、Kafka 在 Chart 外，Redis 默认自带单实例，也可外置。Chart 不备份这些服务。保留原 values、运行时 Secret 和主密钥，核对数据库快照、Kafka 保留期和迁移窗口。

用实际完整配置渲染目标 Chart，检查镜像标签、Ingress、外部服务地址和拓扑。`helm template` 不验证集群内的 Secret、DSN 或连通性。另行核对[必需键与迁移权限](/zh/docs/self-hosting/helm-configuration/#核心配置与运行时-secret)。

```sh wrap
helm template openrum oci://ghcr.io/open-rum/charts/openrum \
  --namespace openrum --version {versions.openrum} -f values.production.yaml
```

确认后执行升级。迁移 Hook 在应用滚动前运行。单独修改外部 Secret 时还需[显式重启](/zh/docs/self-hosting/helm-configuration/#应用修改升级与回滚)。

```sh wrap
helm upgrade openrum oci://ghcr.io/open-rum/charts/openrum \
  --namespace openrum --version {versions.openrum} -f values.production.yaml \
  --wait --timeout 15m
```

```sh wrap
kubectl -n openrum get deployments -l app.kubernetes.io/instance=openrum
helm test openrum --namespace openrum
```

确认五个 Deployment 均已完成更新且可用。`helm test` 只检查集群内部分路径，还要核对公网 HTTPS、控制台版本、托管凭据可用性和新上报事件。

## 跨版本升级

以目标包 `UPGRADE` 中的 `MIN_FROM_VERSION` 为准。来源版本过低时先升级到支持的中间版本。脚本不支持降级。数据库、Kafka 和 Redis 的大版本变更请另排窗口。

## 升级失败与回滚

**单机**。先保留 `.upgrade/<目标版本>/`、日志和备份，按脚本打印的 Compose 参数查看 `ps -a` 与 `logs --tail=200 openrum`。

- 预检失败时先修正配置。全量备份失败后检查旧服务是否已重启。替换文件失败时脚本尝试恢复快照，请检查实际结果。
- 启动或验收失败时，新文件已就位，迁移可能已执行。确认 `STATE`、原备份和项目无误，修复原因后用相同目标和参数重试。只有 `applying` 或 `applied` 状态会复用备份。
- 先用 `./upgrade.sh --rollback --check` 验证备份校验和并核对项目、目标版本与恢复计划。确认后执行 `./upgrade.sh --rollback` 只还原旧文件和环境配置，容器与数据仍需另行处理。打印的命令可能删除 PostgreSQL 数据库或全部项目卷。**停写并保全当前数据，验证备份及兼容性后再恢复。** 在线备份无法回退 ClickHouse。若无法确认旧应用兼容已执行的迁移，请优先修复后重试，或在空服务器上恢复一致的备份。

**Kubernetes**。先保存[迁移日志](/zh/docs/self-hosting/helm-configuration/#安装与迁移)。用 `helm history openrum -n openrum` 确认修订号。只有旧应用兼容当前 Schema 和外部 Secret 时，才执行 `helm rollback openrum <revision> -n openrum --wait`。上面的命令未启用自动回滚。即使使用 Helm 3 的 `--atomic`，也无法撤销已执行的数据库迁移。否则修复后重试，或停写后[恢复一致的备份](/zh/docs/self-hosting/backup-restore/)。

## 进阶说明：迁移机制与物化视图回填

### 版本检查

所有已登录用户都可以在账户菜单中看到当前运行的版本。GitHub Releases 发布了更新的 `v*` 版本时，实例 Owner 和 Admin 还会在账户菜单和 **系统设置 → 实例概览** 中看到提示。实例不能访问 GitHub 时，设置 `OPENRUM_UPDATE_CHECK_ENABLED=false` 关闭检查，见[安全与隐私默认值](/zh/docs/self-hosting/security/privacy/)。

### 迁移如何执行

单机容器启用 `OPENRUM_AUTO_MIGRATE=true`，就绪前迁移。Helm 默认使用迁移 Job。两者都通过 PostgreSQL 咨询锁串行执行，先迁移 PostgreSQL 再迁移 ClickHouse。失败时可能已有部分变更。自定义部署若禁用自动迁移，应在新应用启动前执行 `/app/migrate up all`。

在两个数据库中分别执行以下查询，与目标版本对应的迁移清单比较。

```sql
SELECT version, name FROM openrum_schema_migrations ORDER BY version DESC LIMIT 1;
```

### 物化视图迁移与历史数据回填

新增物化视图只处理后续写入。需要历史指标时，先核对原始数据保留期、磁盘余量和未覆盖的时间范围。依照目标视图定义按不重叠的时间段分批回填，保留 `max(aggregate_expires_at)` 等过期逻辑。复制集群在各分片的 `*_local` 表上处理，避免重复计入。ClickHouse XML 变更后的重启见[单机运维](/zh/docs/self-hosting/docker-operations/#手动升级)。
