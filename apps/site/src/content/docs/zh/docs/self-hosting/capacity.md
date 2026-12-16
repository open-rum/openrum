---
title: 容量规划
description: 根据业务实测流量和保留期估算依赖与服务容量。
appliesTo: Alpha
---

## 按日 PV 估算磁盘

每天 **10 万 PV**（页面浏览量），假设平均每 PV 上报 **10 条事件**，每天约 100 万条事件，预计新增 **1.6 GB**，各类数据达到保留期后合计约 **23 GB**，单机可先选 **100 GB SSD**。

| 日 PV | 每天新增 | 保留期内数据量 | 建议整机 SSD |
| ---: | ---: | ---: | ---: |
| 1 万 | 160 MB | 2.3 GB | 100 GB |
| 10 万 | 1.6 GB | 23 GB | 100 GB |
| 50 万 | 8 GB | 115 GB | 250 GB |
| 100 万 | 16 GB | 230 GB | 500 GB |
| 500 万 | 80 GB | 1.15 TB | 2 TB |

**这是预算示例，尚无实测的每 PV 固定占用。** 表中按十进制计算，包含同一批事件在 Kafka 和 ClickHouse 的占用。磁盘够用不代表单机能处理对应的流量，峰值写入和查询并发需另做压测。

### 每次页面访问上报多少条事件？

以普通项目的默认采样率为例，假设每次访问产生以下数据。

| 事件类型 | 每 PV 产生量（假设） | 采样率 | 平均上报量 |
| --- | ---: | ---: | ---: |
| 页面访问 | 1 次 | 100% | 1 条 |
| 页面性能指标（Web Vitals） | 4 项 | 100% | 4 条 |
| API 请求 | 10 次 | 20% | 2 条 |
| 成功加载的静态资源 | 30 个 | 10% | 3 条 |
| **合计** | **45 条** | — | **10 条** |

SDK 按会话采样，表中是大量会话的平均值。实际性能指标数会随浏览器、页面跳转和用户交互变化。错误、资源加载失败和自定义事件另计。一次上报请求可以包含多条事件。

### 怎么算

假设每条上报事件在 ClickHouse 原始表中平均占 0.5 KB，在 Kafka 中平均占 1 KB。聚合表大小受分组维度和不同取值数量影响，示例另按每 PV 预留 1 KB。以上大小均为预算假设，需用实际落盘数据校准。

| 数据 | 假设每 PV 落盘 | 默认保留时间 | 日均 10 万 PV 的占用 |
| --- | ---: | ---: | ---: |
| ClickHouse 原始事件 | 5 KB | 14 天 | 7 GB |
| ClickHouse 聚合数据 | 1 KB | 90 天 | 9 GB |
| Kafka 消息 | 10 KB | 7 天 | 7 GB |

每天新增量约为日 PV × 16 KB。按各自保留天数计算，稳定流量下总占用约为 **日 PV × 230 KB**。例如，日均 10 万 PV 时，把原始事件从 14 天改为 30 天，需多留约 8 GB。

整机磁盘按 **（保留数据量 + 40 GB）÷ 0.7** 向上选档，生产从 100 GB 起。示例给系统、镜像、日志、PostgreSQL 等预留 40 GB，另留至少 30% 空间用于合并、清理延迟和流量波动。本机备份、额外副本和对象存储另算。详见[数据保留与磁盘管理](/zh/docs/self-hosting/storage-pressure/)。

## 硬件规格起点

| 用途 | CPU 与内存 | 磁盘 | 说明 |
| --- | --- | --- | --- |
| 最低要求 | 4 核、8 GB | 40 GB SSD | 仅供试用和验证 |
| 单机推荐 | 8 核、16 GB | 100 GB 起，推荐 NVMe SSD | 按上表扩容，保留 ClickHouse 内存限制和磁盘保护 |
| **分布式部署推荐起点** | 托管或高可用 PostgreSQL、ClickHouse、Kafka、Redis + 应用节点 | 按保留期与 Kafka 故障缓冲估算 | Chart 默认起点为 `api` 2–8、`ingest` 3–20、`web` 2–6（HPA），`consumer` 按 Kafka 分区数调整，`worker` 1+ |

## 需要收集的输入

试运行时选取连续几天的典型流量，在旧数据开始过期前，分别用各类数据的磁盘净增量除以同期 PV，替换上表的假设值。若已有数据过期，改用同一时间段新写入的数据量。将控制台自监控、压测和没有对应 PV 的自定义事件单独计入。

按各项目的实际采样率估算流量。普通项目的 API 请求采样率默认 20%，内置 **OpenRUM Console** 可能不同，升级时保留原值，详见[项目设置](/zh/docs/product/project-settings/)。一次页面访问可能加载数十个静态资源，`resourceSampleRate` 默认 `0.1`，调高后负载大致按比例增加。

项目速率限制按 Ingest 请求计数。应使用实测的每请求平均事件数换算峰值，并保留运维余量。公式和失败语义见[速率限制](/zh/docs/product/rate-limits/)。

## 依赖压力

结合[架构](/zh/docs/self-hosting/architecture/)阅读。Kafka 的保留余量决定依赖故障时还能
安全接收多久，因此优先估算。

| 依赖       | 重点指标                                 |
| ---------- | ---------------------------------------- |
| Kafka      | Produce 确认 P99、Consumer Lag、保留余量 |
| ClickHouse | 插入成功率、查询延迟、磁盘增长           |
| PostgreSQL | 连接数、控制面写延迟                     |
| Redis      | 内存与驱逐行为                           |
| 对象存储   | Artifact 大小、上传失败                  |

## 端口矩阵与最小防火墙开放清单

公网侧只应开放入口代理（Caddy、Kubernetes Ingress 或自建反向代理 / SLB）。所有后端应用服务与有状态依赖必须保留在私网或容器内网中。

| 组件 | 端口 | 暴露范围 | 用途 |
| --- | --- | --- | --- |
| 公网入口（Caddy / Ingress / SLB） | TCP `80`、TCP `443`（Caddy 终止 TLS 时可选 UDP `443` 用于 HTTP/3） | **公网开放** | Console、`/api/*`、`/sdk/*`、`/ingest/*` 与 ACME 证书续期 |
| `api` / `web` | TCP `8080` | 仅内网 | 位于入口后的 Console API 与静态资源 |
| `ingest` | TCP `8081` | 仅内网 | 位于入口后的事件接收服务 |
| `consumer` / `worker` | TCP `8082` / `8083` | 仅内网 | 健康探针与 Prometheus `/metrics` |
| PostgreSQL | TCP `5432` | 仅私网 | 控制面数据库 |
| ClickHouse | TCP `9000`（原生）、`8123`（HTTP）、`9181`（仅需要 Keeper 时） | 仅私网 | 遥测存储与查询 |
| Kafka | TCP `9092` / `19092`（客户端）、`9093`（控制器） | 仅私网 | 耐久写入缓冲 |
| Redis | TCP `6379` | 仅私网 | 限流、缓存与心跳（OpenRUM 当前客户端不带密码/TLS，必须严格限制私网访问） |

## 已发布实测数据

OpenRUM 在[基准测试与方法](/zh/docs/reference/benchmarks/)公布了单机合成压测数据（Apple M4 Pro 单机共享 8 vCPU / 15.60 GiB Docker Desktop VM，`WORKLOAD=realistic`、`BATCH_SIZE=50`、`QUERY_PROFILE=realistic`，统一应用容器 `openrum` + ClickHouse 25.8 standalone，`openrum-standalone.xml`、`max_threads=4`、Consumer worker 聚批、`parallel_view_processing=1`、内存比率 `0.55`）。请将其作为单机链路基线参考，而非多节点生产容量保证。

| 测量项 | 已发布单机合成基线 | 证据 |
| --- | --- | --- |
| 2026-12-06 历史短测 | 每档 180 秒、10 QPS，首次对账无差额的最高测试档为 10,000 EPS。不能据此外推日 PV 或生产容量 | [方法与限制](/zh/docs/reference/benchmarks/) |
| ClickHouse 每事件存储字节 | 取决于实际负载（随 URL、堆栈、属性长度及压缩比变化） | 请以实际保留样本实测 |
| 每小时流量所需 Kafka 保留量 | 取决于实际负载（按实测 Envelope 字节速率 × 停机缓冲时长估算） | 请以实际流量实测 |

上线前请使用接近生产的输入执行自己的压测，核对[外部依赖](/zh/docs/self-hosting/dependencies/)，并配置[数据保留与磁盘管理](/zh/docs/self-hosting/storage-pressure/)中描述的磁盘、inode、填满预测和 Kafka 保留余量保护。
