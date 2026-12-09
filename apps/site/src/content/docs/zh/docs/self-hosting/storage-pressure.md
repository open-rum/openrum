---
title: 数据保留与磁盘管理
description: 设置遥测数据的保留时间，并在磁盘写满前发现和降载，通过明确的采样与接入保护安全恢复。
appliesTo: Alpha
---

OpenRUM 将控制面元数据存储在 PostgreSQL，将原始遥测与汇总表存储在 ClickHouse，将可选的 Source Map
Artifact 与用户上传头像存储在对象存储中。保留策略让数据量在日常保持有界；当磁盘仍然被写满时，由存储压力保护器保护实例。

## 保留策略

实例级默认值在 **系统设置 → 数据生命周期** 中配置，项目级覆盖在 **项目设置 → 数据管理** 中配置。
默认原始事件保留 14 天（`1`–`90`），聚合数据保留 90 天（`1`–`730`），Source Map 跟随其 Release 保留。

- 原始事件保留时间应尽可能短，仅满足排查和合规需要，不要保留无上限的历史事件。
- 聚合数据可以比原始事件保留更久，但不能保留可识别属性。
- ClickHouse 通过 TTL 和分区删除让数据过期。禁止执行临时的大范围 `DELETE`；缩短保留期前先估算合并、磁盘和查询影响。
- 清理、维护、项目数据清空与项目删除都以可预览、可审计、限速的任务运行，并验证 ClickHouse 和对象存储中没有残留。
- Kafka 和 Redis 不是长期存储。Source Map Artifact 遵循存储桶自己的生命周期规则，独立于事件保留期。
- 备份保留不同于在线数据保留；恢复时仍须遵守删除和隐私承诺。参见[备份与恢复](/zh/docs/self-hosting/backup-restore/)和[安全与隐私默认值](/zh/docs/self-hosting/security/privacy/)。

如需确认策略已作用到新数据，参见[保留期验证](/zh/docs/self-hosting/dependencies/#保留期验证)。

## 磁盘写满时

磁盘写满并不是一种统一故障：ClickHouse 容量不足会让查询数据延迟，Kafka
容量不足会停止 Ingest 的持久化确认，PostgreSQL 容量不足则会中断控制面。
Kafka 未确认写入时，OpenRUM 不会返回伪成功。

### 应安装的告警

在 Helm values 中同时启用 `serviceMonitor` 和 `prometheusRules`。内置规则覆盖：

- 持久卷剩余空间、inode 耗尽、预计写满时间与节点 DiskPressure；
- ClickHouse 容量探测失败与自动保护启用；
- ClickHouse 写入失败和数据新鲜度；
- Kafka Consumer 延迟与按实际保留期计算的剩余缓冲时间。

PVC 规则只覆盖 OpenRUM release 所在 namespace。部署在其他 namespace 或云厂商
中的 PostgreSQL、Kafka、ClickHouse，仍必须配置厂商侧磁盘告警。

### ClickHouse 自动保护

存储压力保护器每 30 秒读取 ClickHouse `system.disks`。磁盘达到 90% 时，
Browser SDK 的事件、错误和 API 采样率会被限制到 10%；达到 95% 时，Ingest
开启硬熔断，不再读取或写入 envelope，而是返回空的 `202` 接收结果。这个明确的
丢弃策略可以避免磁盘满时产生重试风暴。两种保护都要等磁盘降回 90% 以下才解除。

```yaml
config:
  kafkaRetentionDuration: 168h # 必须与真实 topic 保留期一致
  storagePressure:
    guardEnabled: true
    warningFreeRatio: "0.15"
    criticalFreeRatio: "0.10"
    hardStopFreeRatio: "0.05"
    recoveryFreeRatio: "0.10"
    emergencySampleRate: "0.10"
    pollInterval: 30s
serviceMonitor:
  enabled: true
prometheusRules:
  enabled: true
```

单机 Docker 默认已开启该保护，阈值相同。需要调整时，在 `.env.production` 中设置对应变量，
然后执行 `compose up -d openrum` 重建容器（`compose` 函数见
[生产 Docker 运维](/zh/docs/self-hosting/docker-operations/)）：

```sh title=".env.production"
OPENRUM_KAFKA_RETENTION_DURATION=168h # 必须与真实 topic 保留期一致
OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED=true
OPENRUM_STORAGE_WARNING_FREE_RATIO=0.15
OPENRUM_STORAGE_CRITICAL_FREE_RATIO=0.10
OPENRUM_STORAGE_HARD_STOP_FREE_RATIO=0.05
OPENRUM_STORAGE_RECOVERY_FREE_RATIO=0.10
OPENRUM_STORAGE_EMERGENCY_SAMPLE_RATE=0.10
OPENRUM_STORAGE_POLL_INTERVAL=30s
```

单机未部署 Prometheus 时，可以直接依赖控制台：全局 Banner 与 **系统设置 → 实例概览**
会显示容量和当前生效的保护。单机上 Kafka、PostgreSQL 与 ClickHouse 共用宿主机磁盘，仍建议用
自己的监控关注宿主机磁盘空间。

ClickHouse 账号必须能读取 `system.disks`。从未进入硬熔断时，探测失败会保持开放，
同时输出 `openrum_storage_capacity_probe_success 0`，Instance 概览也会显示容量未知；
一旦确认进入硬熔断，就必须由成功的容量探测确认恢复后才会重新开放。这项保护不会
自动扩容，也无法保护部署在其他位置的 Kafka 磁盘。

### Console 中的表现

每个 Console 页面顶部都会针对容量偏低、自动降采样和 Ingest 硬熔断显示全局 Banner。
Instance Settings 还会展示 ClickHouse 已用/剩余容量和当前保护状态；Project 页面
继续在数据尚未完成查询入库时显示“数据延迟”。

达到容量阈值后，Instance Owner 可以点击硬熔断 Banner 中的“立即清理旧数据”，或进入
**系统设置 → 数据生命周期 → 紧急存储恢复**：

1. 点击“生成推荐清理方案”。系统自动选择最旧的完整 Project/月数据；不需要执行命令。
2. 检查当前使用率、预计释放空间和清理后使用率。只有已经结束超过 24 小时的完整自然月
   才能被选择；即使本月暂时没有新数据，也不会清理本月。
3. 输入“清理旧数据”并重新验证 Instance Owner 身份。页面会持续显示后台任务进度。
4. 成功释放空间后仍由容量保护器重新检测；低于 90% 才自动恢复数据接入。

紧急清理与普通保留期不同：它删除完整 ClickHouse 分区，以避免磁盘已满时执行大范围
数据改写。如果可安全删除的旧月份不足以降到 85%，页面会明确提示仍需扩容。删除不可恢复。

恢复时请遵循 [ClickHouse](/zh/docs/self-hosting/dependencies/#clickhouse) 和
[Kafka](/zh/docs/self-hosting/dependencies/#kafka) 运维要点。不要为了腾空间直接删除数据库文件、
Kafka topic 或 Docker volume。
