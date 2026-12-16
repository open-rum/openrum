---
title: 故障排查
description: 先排查生产环境的启动、登录、事件缺失、Source Map 与 ClickHouse 问题，再看本地开发问题。
appliesTo: Alpha
---

本页先讲生产环境问题，每项检查分别给出单机部署与分布式部署的命令。使用单机部署时，请在部署目录中使用
[生产 Docker 运维](/zh/docs/self-hosting/docker-operations/)里定义的 `compose` 函数执行命令；`openrum`
是同时承担 API、Ingest、Consumer 与 Worker 的单个容器。Kubernetes 示例假定命名空间为 `openrum`，每个服务
是独立的 Deployment，标签 `app.kubernetes.io/component` 分别为 `api`、`ingest`、`consumer`、`worker`
或 `web`。本地开发问题见[页面末尾](#本地开发)。

## 服务无法就绪

**单机部署（Docker Compose）**

```sh
compose ps -a
compose logs --tail=200 openrum
curl -sS https://<你的域名>/health/ready
```

`postgres`、`clickhouse`、`kafka`、`redis` 与 `openrum` 应为 `Up (healthy)`，`kafka-init` 应为
`Exited (0)`。`openrum` 启动时会执行数据库迁移；迁移失败，或 PostgreSQL、ClickHouse、Kafka、Redis 不可达，
都会出现在日志开头，容器会持续重启直到问题解决。

**分布式部署（Kubernetes + Helm）**

```sh
kubectl -n openrum get pods
kubectl -n openrum logs -l app.kubernetes.io/component=migration --tail=-1
kubectl -n openrum logs -l app.kubernetes.io/component=api --tail=200
kubectl -n openrum describe pod <pod 名称>
```

迁移 Job 作为 Helm 的 pre-install 与 pre-upgrade hook，在各 Deployment 滚动之前运行。失败时按日志修复原因，
再重新执行 `helm upgrade`。Pod 启动后迟迟不就绪，说明 `/health/ready` 探针失败，该探针会检查服务依赖的数据库；
`describe pod` 会显示探针失败记录。参见 [迁移排查](/zh/docs/self-hosting/helm-configuration/#安装与迁移)。

两种部署中，只有服务能连通其依赖时 `/health/ready` 才返回 `200`。重启任何服务之前，先检查托管服务的凭据与网络访问。

## 控制台能打开但登录失败

- **`PUBLIC_BASE_URL`** 必须与用户在浏览器中输入的 `https://` 地址完全一致，非标准端口也要包含。生产环境中
  使用 `http://` 时服务会拒绝启动。
- **反代请求头：** 每一层代理都必须保留浏览器的 `Origin`、`Host` 与 `Cookie` 请求头。同源 CSRF 会比较 `Origin`
  与 `PUBLIC_BASE_URL`，改写域名会让所有写操作失败。参见[反向代理](/zh/docs/self-hosting/reverse-proxy/)。
- **HTTPS Cookie：** 生产环境的会话 Cookie 带 `Secure` 属性，浏览器只会通过 HTTPS 发送。请在代理或 CDN 终止 TLS；
  使用 Cloudflare 时选择 **Full (strict)**，不要使用 **Flexible**。
- **首次登录：** OpenRUM 没有默认账号。打开 `https://<你的域名>/setup` 创建第一个实例 Owner；初始化之后
  `/setup` 只会返回控制台页面。
- **外部登录：** 在服务商处登记的回调地址必须是 `PUBLIC_BASE_URL` 加上
  `/api/v1/auth/providers/<provider>/callback`，不一致时会在服务商跳转回来时失败。参见[登录配置](/zh/docs/getting-started/sign-in/)。

## 事件没有出现

沿事件从浏览器到 ClickHouse 的路径逐段检查，停在第一个出问题的环节：

1. **SDK**。确认 `dsn` 属于目标项目。检查 `POST /ingest/v1/envelope` 的 [`accepted`、`rejected` 与存储压力响应头](/zh/docs/reference/ingest-responses/)。硬停止或全无效批次也能返回 2xx。
2. **Origin：** 页面来源在项目允许的 Origin 列表中。Ingest 返回 `401` 或 `403` 时，SDK 会在当前页面内停止上报且不输出日志，
   参见 [DSN 被拒绝会让整个页面停止上报](/zh/docs/sdk/browser/#dsn-被拒绝会让整个页面停止上报)。
3. **Ingest：** 在 `compose logs openrum` 或 `kubectl -n openrum logs -l app.kubernetes.io/component=ingest`
   中查找被拒绝的请求。
4. **Kafka 与 Consumer：** 消费积压应接近零。单机执行
   `compose exec -T kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server kafka:19092 --group openrum-consumer-v1 --describe`；
   Kubernetes 查看 Consumer 日志，以及 Kafka 服务商提供的 `openrum-consumer-v1` 消费积压。
5. **ClickHouse：** 出现存储压力 Banner 时，事件正在被降采样或丢弃，参见
   [ClickHouse 容量与存储压力](#clickhouse-容量与存储压力)。
6. **控制台：** 用较宽的时间范围打开 **事件**，再用相同的 `session_id` 查看 **会话**。

### 调查路径不完整

| 现象 | 可能原因 | 下一步 |
| --- | --- | --- |
| 行为图表为空 | 尚未收到事件，或 ClickHouse 异常 | 访问已接入 SDK 的业务应用，再检查 Consumer 和 ClickHouse |
| 会话没有错误 | 该会话确实无错误事件 | 在会话列表中筛选包含错误的会话 |
| Issue 无源码栈 | 未配置对象存储，或没有与栈帧匹配的 Artifact | 参见 [Source Map 上传失败](#source-map-上传失败) |
| API 面板为空 | 未捕获 fetch/XHR 或采样关闭 | 从示例应用触发请求 |

## Source Map 上传失败

对象存储是可选的。只有需要还原栈帧时才配置 OSS 或 S3 兼容 Bucket，然后按照[配置对象存储](/zh/docs/self-hosting/object-storage-setup/)和 [Source Map](/zh/docs/sdk/source-maps/) 操作。

插件和 CLI 会为每个失败的文件输出一行，包含 API 错误码和 Request ID。按下表查找错误码；需要服务端细节时，用 Request ID 搜索 API 和 Worker 日志。

| 错误码 | 含义 | 处理方法 |
| --- | --- | --- |
| `OBJECT_STORAGE_NOT_CONFIGURED`（503） | Instance 没有配置对象存储。插件会停止上传剩余文件。 | 由 Instance 管理员通过环境变量或 **系统设置 → 对象存储** 配置 OSS 或 S3，参见[配置对象存储](/zh/docs/self-hosting/object-storage-setup/)。 |
| `OBJECT_STORAGE_UNAVAILABLE`（503） | 已配置存储，但当前客户端无法使用：凭据错误、Bucket 被删除、网络或 DNS 故障，或供应商故障。插件会重试 2 次。 | 检查 API 日志和供应商状态。Console 托管的配置约 30 秒内同步到所有 API 和 Worker 副本，修改后至少等待这么久再重试。故障处置参见[运维与恢复](/zh/docs/self-hosting/object-storage-setup/#运维与恢复)。 |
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

## ClickHouse 容量与存储压力

| 现象 | 可能原因 | 下一步 |
| --- | --- | --- |
| 查询报 ClickHouse `MEMORY_LIMIT_EXCEEDED`（`code 241`） | Mark/Index 缓存未设上限、高开销 `system.*_log` 堆积，或读写并发下存在重扫描 | 检查 ClickHouse 内存护栏并用 `system.query_log` 定位重查询；见 [ClickHouse 运维要点](/zh/docs/self-hosting/dependencies/#内存压力与慢查询排查) |
| 升级后 **Performance** 或 **Sessions** 在升级前的历史窗口为空，但新流量正常显示 | 新版本新增了 ClickHouse 物化视图（`performance_metrics_1m` / `session_metrics_1h`），只捕获迁移后的写入 | 确认迁移已完成，然后按时间窗分批回填历史数据；见[升级](/zh/docs/self-hosting/upgrades/#物化视图迁移与历史数据回填) |
| 控制台 Banner 提示存储压力降采样 | ClickHouse 磁盘使用率超过 90%，SDK 采样率被限制 | 扩容 ClickHouse 数据卷或执行预览后的紧急清理；使用率回到 90% 以下后恢复正常采样。见[数据保留与磁盘管理](/zh/docs/self-hosting/storage-pressure/) |
| 控制台 Banner 提示 Ingest 硬停 | ClickHouse 磁盘使用率超过 95%，Ingest 接收后直接丢弃事件以避免重试风暴 | 由实例 Owner 点击 Banner 中的“立即清理旧数据”，或扩容存储。不要为腾空间删除数据库文件、Kafka topic 或 Docker volume |
| 实例概览显示容量未知 | ClickHouse 账号无法读取 `system.disks` | 为该账号授予 `system.disks` 读取权限；在此之前保护器无法保护磁盘 |

## 本地开发

以下检查适用于在仓库根目录用 `pnpm openrum` 启动的开发环境。

1. 确认 Docker、Compose v2 可用，且 `4173`（`CONSOLE_PORT`）、`8080`（`OPENRUM_PORT`）、`5433`、`8123`、`9000`、`9092`、`6379` 未被占用。端口冲突时在 `deploy/compose/.env` 中覆盖。
2. 查看服务状态与日志：

   ```sh
   pnpm openrum status
   pnpm openrum logs openrum
   pnpm openrum logs web
   ```

3. 使用与 `PUBLIC_BASE_URL` 一致的 `http://127.0.0.1:4173` 打开控制台。
4. 直接检查 `http://127.0.0.1:8080/health/ready` 确认后端就绪。`up` 模式下 `http://127.0.0.1:4173/health/ready` 只表示 Web Nginx 存活，不会探测 `openrum` 或后端数据库：
   - 两种模式（`pnpm openrum dev` 与 `pnpm openrum up`）：`curl --fail http://127.0.0.1:8080/health/ready`
   - 容器内检查（`pnpm openrum up`）：`docker compose -f deploy/compose/docker-compose.yml exec openrum wget -qO- http://127.0.0.1:8080/health/ready`
5. 在 `/setup` 创建首位管理员。不能用本地数据库密码登录控制台。如需模拟事件，可在 [dev 模式手动生成测试数据](/zh/docs/getting-started/local-development/#生成测试数据)。
6. 只有明确要清空本地数据时才执行：

   ```sh
   pnpm openrum reset
   ```

## 仍无法解决

- [容量规划](/zh/docs/self-hosting/capacity/)
- [外部依赖与数据库运维](/zh/docs/self-hosting/dependencies/)
- 对公网开放 Instance 前阅读[威胁模型](/zh/docs/self-hosting/security/threat-model/)
- 提交仓库 Issue，并附 Compose 或 Pod 状态、Request ID 和脱敏日志
