---
title: 容量规划
description: 根据实测流量估算依赖与服务容量，而不是按演示数据推断。
appliesTo: Alpha
---

Compose 演示数据只用于产品体验，不能用于生产容量估算。规划应从实测 PV、自定义事件、
错误率、API 请求量和保留期开始。

## 需要收集的输入

- 峰值 EPS 与每日事件量
- 会话时长与每会话事件数
- 错误、API 请求和静态资源采样率
- 原始数据与聚合数据保留天数
- Source Map Artifact 大小与上传频率

先用采样率折算预期流量。静态资源 Event 是数据量最大的一类：一次页面访问可能加载数十个资源，默认
`resourceSampleRate` 为 `0.1`，调高后负载大致按比例增加。项目速率限制按 Ingest 请求而不是事件计数；应使用实测的
每请求平均事件数换算峰值，并保留运维余量。公式和失败语义见[速率限制](/zh/docs/product/rate-limits/)。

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

## 硬件规格起点

以下基线用于区分最小验证环境与生产推荐起点；若实测事件速率、保留周期或并发查询更高，请按实测数据上调。

| 档位 | CPU 与内存 | 磁盘 | 说明 |
| --- | --- | --- | --- |
| **最小验证 / 评估规格** | 4 vCPU，8 GiB RAM | 40 GiB SSD | 足以运行 `docker-compose.yml` 或预发验证；不应用于持续生产流量 |
| **单机生产推荐起点** | 4–8 vCPU，16 GiB RAM | 100+ GiB SSD（推荐 NVMe） | 运行 `production.compose.yml` 及内置 PostgreSQL、ClickHouse、Kafka、Redis。保持 ClickHouse 内存护栏启用（`deploy/compose/clickhouse/config.d/openrum-standalone.xml` 或 `openrum-cluster.xml`：`mark_cache_size` 与 `primary_index_cache_size` 上限 `256 MiB`、`uncompressed_cache_size` 为 `0`、`max_server_memory_usage_to_ram_ratio` 为 `0.55`、`CLICKHOUSE_MAX_THREADS=4`、Consumer 默认 worker 聚批参数）并开启存储压力保护 |
| **Kubernetes 生产起点** | 托管或高可用 PostgreSQL、ClickHouse、Kafka、Redis + 应用节点 | 按保留期与 Kafka 故障缓冲估算 | Chart 默认起点为 `api` 2–8、`ingest` 3–20、`web` 2–6（HPA），`consumer` 按 Kafka 分区数调整，`worker` 1+ |

## 端口矩阵与最小防火墙开放清单

公网侧只应开放入口代理（Caddy、Kubernetes Ingress 或自建反向代理 / SLB）。所有后端应用服务与有状态依赖必须保留在私网或容器内网中。

| 组件 | 端口 | 暴露范围 | 用途 |
| --- | --- | --- | --- |
| 公网入口（Caddy / Ingress / SLB） | TCP `80`、TCP `443`（Caddy 终止 TLS 时可选 UDP `443` 用于 HTTP/3） | **公网开放** | Console、`/api/*`、`/sdk/*`、`/ingest/*` 与 ACME 证书续期 |
| `api` / `web` | TCP `8080` | 仅内网 | 位于入口后的 Console API 与静态资源 |
| `ingest` | TCP `8081` | 仅内网 | 位于入口后的事件接收服务 |
| `consumer` / `worker` | TCP `8082` / `8083` | 仅内网 | 健康探针与 Prometheus `/metrics` |
| PostgreSQL | TCP `5432` | 仅私网 | 控制面数据库 |
| ClickHouse | TCP `9000`（原生）、`8123`（HTTP）、`9181`（Keeper） | 仅私网 | 遥测存储与查询 |
| Kafka | TCP `9092` / `19092`（客户端）、`9093`（控制器） | 仅私网 | 耐久写入缓冲 |
| Redis | TCP `6379` | 仅私网 | 限流、缓存与心跳（OpenRUM 当前客户端不带密码/TLS，必须严格限制私网访问） |

## 已发布实测数据

OpenRUM 在[基准测试与方法](/zh/docs/reference/benchmarks/)公布了单机合成压测数据（Apple M4 Pro 单机共享 8 vCPU / 15.60 GiB Docker Desktop VM，`WORKLOAD=realistic`、`BATCH_SIZE=50`、`QUERY_PROFILE=realistic`，统一应用容器 `openrum` + ClickHouse 25.8 standalone，`openrum-standalone.xml`、`max_threads=4`、Consumer worker 聚批、`parallel_view_processing=1`、内存比率 `0.55`）。请将其作为单机链路基线参考，而非多节点生产容量保证。

| 测量项 | 已发布单机合成基线 | 证据 |
| --- | --- | --- |
| 零积压安全水位（`10,000/s`，180 s） | **10,000 events/s**（约 8.64 亿/天，`BATCH_SIZE=50` 下 200 envelopes/s）+ **10 QPS**：1,800,050 条事件，Ingest P95 `56.09 ms`，Query P95 `127.33 ms`，0% 失败，`0.07 s` 追平，ClickHouse 内存均 `1.92` / 峰 `2.33 GiB` | [实测结果](/zh/docs/reference/benchmarks/#实测结果) |
| 近稳态上限（`12,000/s`，180 s） | **12,000 events/s**（约 10.4 亿/天）+ **10 QPS**：2,160,000 条事件，Ingest P95 `88.87 ms`，Query P95 `155.49 ms`，0% 失败，`2.24 s` 追平，末分钟入库 `11,929 rows/s` | [实测结果](/zh/docs/reference/benchmarks/#实测结果) |
| Kafka 缓冲洪峰验证（`15,000/s`，180 s） | **15,000 events/s**（约 13.0 亿/天）+ **10 QPS**：2,700,050 条事件，末分钟入库 `14,955 rows/s`，`13.14 s` 追平，**0 丢数、0 OOM、0 重启，Query P95 `181.07 ms`** | [实测结果](/zh/docs/reference/benchmarks/#实测结果) |
| ClickHouse 每事件存储字节 | 取决于实际负载（随 URL、堆栈、属性长度及压缩比变化） | 请以实际保留样本实测 |
| 每小时流量所需 Kafka 保留量 | 取决于实际负载（按实测 Envelope 字节速率 × 停机缓冲时长估算） | 请以实际流量实测 |

上线前请使用接近生产的输入执行自己的压测，核对[外部依赖](/zh/docs/self-hosting/dependencies/)，并配置[数据保留与磁盘管理](/zh/docs/self-hosting/storage-pressure/)中描述的磁盘、inode、填满预测和 Kafka 保留余量保护。
