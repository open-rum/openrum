---
title: 故障排查
description: 排查本地启动、事件缺失、登录和 Source Map 问题。
appliesTo: Alpha
---

## 本地 Compose 无法健康启动

1. 确认 Docker、Compose v2 可用，且 `4173`（`CONSOLE_PORT`）、`8080`（`OPENRUM_PORT`）、`5433`、`8123`、`9000`、`9092`、`6379` 未占用。
2. 查看服务状态：

```sh
docker compose -f deploy/compose/docker-compose.yml ps
docker compose -f deploy/compose/docker-compose.yml logs --tail=100 openrum web
```

3. 在 `deploy/compose/.env` 覆盖冲突端口。
4. 只有明确要清空本地数据时才执行 `docker compose -f deploy/compose/docker-compose.yml down -v`。

## Console 可以打开但登录失败

- 使用与 `PUBLIC_BASE_URL` 一致的 `http://127.0.0.1:4173`。
- 直接检查 `http://127.0.0.1:8080/health/ready` 确认后端就绪（注意 `up` 模式下 `http://127.0.0.1:4173/health/ready` 仅表示 Web Nginx 存活，不会探测 `openrum` 或后端数据库）：
  - 两种模式（`pnpm openrum dev` 与 `pnpm openrum up`）：`curl --fail http://127.0.0.1:8080/health/ready`
  - 容器内检查（`pnpm openrum up`）：`docker compose -f deploy/compose/docker-compose.yml exec openrum wget -qO- http://127.0.0.1:8080/health/ready`
- 确认已完成首次访问的 `/setup` 初始化注册；本地不会预置默认账号。

## 事件没有出现

1. 检查 Browser SDK `dsn` 与项目允许的 Origin。
2. 检查 Ingest 日志和项目 Key 的 Origin Allowlist。
3. 确认 Kafka、Consumer 和 ClickHouse 健康。
4. 在较宽时间范围查看“事件”，再用相同 `session_id` 查看“会话”。

## 调查路径不完整

| 现象 | 可能原因 | 下一步 |
| --- | --- | --- |
| 行为图表为空 | 尚未收到事件，或 ClickHouse 异常 | 通过示例应用或本地“测试数据生成器”发送测试事件，并检查 Consumer/ClickHouse |
| 会话没有错误 | 该会话确实无错误事件 | 在会话列表中筛选包含错误的会话 |
| Issue 无源码栈 | 未配置对象存储，或没有与栈帧匹配的 Artifact | 参见 [Source Map 上传失败](#source-map-上传失败) |
| API 面板为空 | 未捕获 fetch/XHR 或采样关闭 | 从示例应用触发请求 |

## Source Map 上传失败

对象存储是可选的。只有需要还原栈帧时才配置 OSS 或 S3 兼容 Bucket，然后按照[配置对象存储](/zh/docs/self-hosting/object-storage-setup/)和 [Source Map](/zh/docs/sdk/source-maps/) 操作。

插件和 CLI 会为每个失败的文件输出一行，包含 API 错误码和 Request ID。按下表查找错误码；需要服务端细节时，用 Request ID 搜索 API 和 Worker 日志。

| 错误码 | 含义 | 处理方法 |
| --- | --- | --- |
| `OBJECT_STORAGE_NOT_CONFIGURED`（503） | Instance 没有配置对象存储。插件会停止上传剩余文件。 | 由 Instance 管理员通过环境变量或 **系统设置 → 对象存储** 配置 OSS 或 S3，参见[配置对象存储](/zh/docs/self-hosting/object-storage-setup/)。 |
| `OBJECT_STORAGE_UNAVAILABLE`（503） | 已配置存储，但当前客户端无法使用：凭据错误、Bucket 被删除、网络或 DNS 故障，或供应商故障。插件会重试 2 次。 | 检查 API 日志和供应商状态。Console 托管的配置约 30 秒内同步到所有 API 和 Worker 副本，修改后至少等待这么久再重试。故障处置参见[对象存储运维手册](/zh/docs/self-hosting/object-storage/)。 |
| `ARTIFACT_TOO_LARGE`（400） | 单个 Source Map 超过 64 MiB。插件会在上传前拒绝这类文件。 | 拆分产物，例如使用 `build.rollupOptions.output.manualChunks`，让每个 Source Map 更小。 |
| `ARTIFACT_EXISTS`（409） | 该 Release 已有同名且可用的 Source Map，但内容不同，通常是内容变化的构建沿用了旧 Release 版本号。 | 为变化后的构建使用新 Release。确实需要覆盖时，设置 `replace: true` 或传入 `--replace`。内容相同的重复上传会被跳过，不会触发此错误。 |
| `ARTIFACT_MISMATCH`（422） | 上传字节的大小或 SHA-256 与声明不一致，例如反向代理改写了请求体、传输中断，或未完成的上传已被清理。该文件会被标记为失败，不会用于堆栈还原。 | 重新上传。若反复出现，检查 CI Runner 与 OpenRUM API 之间的反向代理配置。凭据没有 `DeleteObject` 权限时，校验失败的已完成对象会留在存储桶中，API 日志会记录其对象键。 |
| `ARTIFACT_INCOMPLETE`（409）/ `PART_SIZE_MISMATCH`（400） | 某个 8 MiB 上传分片未完整到达存储。 | 重新上传。如果代理返回 HTTP `413`，请将代理请求体上限提高到至少 16 MiB。 |
| 仅大于 8 MiB 的文件返回 `OBJECT_STORAGE_UNAVAILABLE` | 较大的文件使用对象存储原生分片上传，凭据或服务商拒绝了该操作。 | 在 **系统设置 → 对象存储** 中点击 **测试连接**，分片上传警告会说明缺少的权限，参见[权限说明](/zh/docs/self-hosting/object-storage-setup/#配置步骤)。 |
| `UPLOAD_BUSY`（429） | API 当前并发上传达到上限。插件会自动按 `Retry-After` 等待并重试。 | 若重试后仍失败，可调低 `concurrency` 或稍后重跑构建任务。 |
| `INVALID_UPLOAD_TOKEN`（401） | 令牌格式错误、不存在或已吊销。 | 在 **项目设置 → Source Map → 上传令牌** 新建令牌，并更新 CI Secret `OPENRUM_UPLOAD_TOKEN`。 |
| `NOT_FOUND`（404） | 项目 ID 错误，或令牌属于另一个项目。 | 使用签发该令牌的项目的 ID。 |

### 上传成功但栈帧仍未还原

从 **错误** 打开该错误，每个未还原的帧都会显示原因：

- **`missing_artifact`** 几乎都是命名不匹配。Artifact 名称必须等于脚本 URL 的路径（去掉协议、域名、查询参数和开头的 `/`）加 `.map`。在 **Source Map** 页对比栈帧 URL 与该 Release 已上传的名称。站点部署在子路径或 CDN 前缀下时，设置 `urlPrefix` 让名称包含该前缀。可用发布页的匹配测试器检查单个栈帧。
- **`missing_release`** 表示事件没有 `release`，需要在 SDK `init()` 中设置 `release`。
- **`ambiguous_artifact`**，或 Source Map 上传到了另一个 Release：SDK 的 `release` 和 `dist` 必须与插件使用的值完全一致。

缺失的 Artifact 变为可用后，近 7 天内的错误会自动重新还原，因此修复上传也会修复近期事件。

## 生产运行常见问题

| 现象 | 可能原因 | 下一步 |
| --- | --- | --- |
| 单机 Docker `openrum` 容器无法就绪 | 启动自动迁移失败，或 PostgreSQL / ClickHouse / Kafka / Redis 不可达 | 查看 `docker compose --env-file deploy/compose/.env.production -f deploy/compose/production.compose.yml logs --tail=100 openrum` 与 `curl -sS https://<域名>/health/ready` |
| 升级后 **Performance** 或 **Sessions** 在升级前的历史窗口为空，但新流量正常显示 | 新版本新增了 ClickHouse 物化视图（`performance_metrics_1m` / `session_metrics_1h`），默认只捕获迁移后的增量写入 | 确认迁移已完成，然后按时间窗分批回填历史数据；见[升级](/zh/docs/self-hosting/upgrades/#物化视图迁移与历史数据回填) |
| 查询报 ClickHouse `MEMORY_LIMIT_EXCEEDED`（`code 241`） | Mark/Index 缓存未设上限、高开销 `system.*_log` 堆积，或读写并发下存在重扫描 | 检查 ClickHouse 内存护栏并用 `system.query_log` 定位重查询；见 [ClickHouse 运行手册](/zh/docs/self-hosting/clickhouse/#内存压力与慢查询排查) |
| 控制台横幅提示存储压力降采样或写入硬停 | ClickHouse 剩余磁盘空间低于配置的告警/降采样/硬停阈值 | 扩容 ClickHouse 数据卷或在实例设置中执行预览后的紧急清理；见[存储压力](/zh/docs/self-hosting/storage-pressure/) |

## 仍无法解决

- [容量规划](/zh/docs/self-hosting/capacity/)
- 侧边栏 **依赖 runbook** 下的各依赖运维手册
- 对公网开放 Instance 前阅读[威胁模型](/zh/docs/self-hosting/security/threat-model/)
- 提交仓库 Issue，并附 Compose 状态、Request ID 和脱敏日志
