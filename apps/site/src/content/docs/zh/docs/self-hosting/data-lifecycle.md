---
title: 数据生命周期
description: 原始遥测与聚合数据的保留、到期和受控清理。
appliesTo: Alpha
---

OpenRUM 将控制面元数据存储在 PostgreSQL，将原始遥测与汇总表存储在 ClickHouse，将上传的 Source Map Artifact 与用户头像存储在可选对象存储中。各层必须使用明确且相互一致的保留策略。

## 原则

- 原始事件保留时间应尽可能短，仅满足排查和合规需要，不要默认保留无上限的历史事件。
- 聚合数据可以比原始事件保留更久，但不能意外保留可识别属性。
- ClickHouse 使用 TTL 和分区清理，禁止在事故中执行未经评审的大范围 `DELETE`。
- 清理、维护、项目数据清空与项目删除任务必须支持预览、审计、重试和速率限制，并验证 ClickHouse 和对象存储均无残留。
- Kafka 和 Redis 不是分析查询的长期事实来源。
- 可选的 Source Map Artifact 遵循独立于事件保留期的对象存储生命周期规则。
- 备份保留不等同于在线数据保留；恢复流程必须遵守删除和隐私承诺。
- 缩短保留期前先估算合并、磁盘和查询影响，并保留回滚证据。

实例级默认保留期在 **系统设置 → 数据生命周期** 中配置，项目级覆盖在 **项目设置 → 数据管理** 中配置。磁盘压力处置参见[存储压力](/zh/docs/self-hosting/storage-pressure/)，备份边界参见[备份与恢复](/zh/docs/self-hosting/backup-restore/)，隐私默认值参见[安全与隐私默认值](/zh/docs/self-hosting/security/privacy/)。
