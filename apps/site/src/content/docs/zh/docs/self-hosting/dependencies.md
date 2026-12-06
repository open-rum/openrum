---
title: 外部依赖
description: PostgreSQL、ClickHouse、Kafka、Redis 和可选对象存储的要求。
---

生产部署应使用具备备份、监控、认证和故障切换能力的依赖服务。

## 拓扑

| 依赖 | 职责 | 必需 |
| --- | --- | --- |
| **PostgreSQL** | 用户、组织、项目、密钥、Release、Issue 工作流与审计状态 | 是 |
| **ClickHouse** | 不可变事件与查询聚合（开启存储压力保护时也会被 Ingest 探测） | 是 |
| **Kafka** | 接收与持久化之间的耐久缓冲 | 是 |
| **Redis** | 配额、短期状态、缓存、速率限制与可选 Worker 心跳 | 是 |
| **对象存储** | Source Map Artifact 与用户上传头像（阿里云 OSS 或 S3 兼容） | 否 |

## PostgreSQL

只允许服务私网访问，启用 TLS、备份和时间点恢复。参见 [PostgreSQL](/zh/docs/self-hosting/postgres/)。

## ClickHouse

容量必须覆盖原始事件、聚合、保留期和合并空间；当 `OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED=true` 时，Ingest 也会查询 `system.disks` 探测磁盘压力。参见 [ClickHouse](/zh/docs/self-hosting/clickhouse/)。

## Kafka

生产确认必须保证耐久写入，保留时间要覆盖可接受的 Consumer 停机窗口。参见 [Kafka](/zh/docs/self-hosting/kafka/)。

## Redis

Redis 不是事实来源，用于限流、查询缓存、接入状态，以及在配置 `REDIS_ADDR` 时记录可选的 Worker 存活心跳；连不上时 API 和 Ingest 会报告未就绪。Helm Chart 可以替你运行一个单实例 Redis，也可以使用你自己的，见 [Redis：自带或外部](/zh/docs/self-hosting/kubernetes/#redis自带或外部)和 [Redis](/zh/docs/self-hosting/redis/)。

## 对象存储

不需要 Source Map 或用户自定义头像时可以不配置。启用后支持阿里云 OSS 或 S3 兼容存储，使用私有 Bucket、最小权限和工作负载身份。参见[配置对象存储](/zh/docs/self-hosting/object-storage-setup/)与[对象存储](/zh/docs/self-hosting/object-storage/)。

## 容量起点

不要从演示流量推导生产容量。使用实际信封大小、事件率、保留期、查询并发和故障恢复窗口进行压测，参见[容量规划](/zh/docs/self-hosting/capacity/)。
