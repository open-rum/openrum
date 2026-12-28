---
title: 配置参考
description: OpenRUM 各服务读取的全部环境变量，包含默认值、是否必填和用途。
appliesTo: Alpha
---

<!-- GENERATED: scripts/docs/generate-reference.mjs -->

由 `internal/config` 生成，请勿手工编辑。

这里是 OpenRUM 各服务读取的环境变量。使用 Helm Chart 时，通常通过 [Helm values](/zh/docs/reference/helm-values/) 和运行时 Secret 来设置，不需要手动写这些变量。带凭据的值应放进 Secret，不要写进会提交的 values 文件。

## 基础

所有服务都会读取。

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `APP_ENV` | 所有服务 | — | 运行环境：`development`、`test`、`staging` 或 `production`。`production` 会强制 HTTPS 并校验对象存储端点白名单。 |
| `PUBLIC_BASE_URL` | 所有服务 | — | 用户打开控制台的地址，绝对 URL，例如 `https://rum.example.com`。生产环境必须是 HTTPS。 |
| `OPENRUM_UPDATE_CHECK_ENABLED` | 否 | `true` | 为 `true` 时，API 会向 GitHub Releases 查询是否有更新的 Product 版本（`v*`）以便实例管理员看到升级提示，并在 `OPENRUM_DOCS_URL` 留空时读取仓库主页作为文档地址。请求只带标准 `Accept` 与 `User-Agent: openrum/<version>`，不发送任何实例或用户数据。隔离网络或策略禁止外联时设为 `false`。离线或限流时静默降级。 |
| `OPENRUM_MCP_ENABLED` | 否 | `true` | 为 `true` 时，API 在 `/mcp` 提供远程 MCP 端点，AI 工具使用个人访问令牌访问。设为 `false` 可关闭该端点，此时已有令牌不再起作用。 |
| `OPENRUM_MCP_RATE_LIMIT_PER_MINUTE` | 否 | `60` | 每个个人访问令牌每分钟允许的 `POST /mcp` 请求上限（`0`–`10000`）。设为 `0` 可关闭按令牌频率限流。 |
| `OPENRUM_MCP_MAX_CONCURRENCY` | 否 | `4` | 每个个人访问令牌允许同时在途的 `POST /mcp` 最大并发请求数（`0`–`128`）。设为 `0` 可关闭按令牌并发限制。 |
| `OPENRUM_DOCS_URL` | 否 | 空 | 控制台文档入口跳转的基础地址（例如 `https://openrum.dev/docs` 或自建文档地址）。留空且 `OPENRUM_UPDATE_CHECK_ENABLED` 为 `true` 时，API 会自动拉取 OpenRUM GitHub 仓库配置的主页地址并缓存。 |
| `OPENRUM_AUTO_MIGRATE` | 否 | `false` | 为 `true` 时，`openrum-server`（单机部署的统一应用容器）或 `api` 会在提供 HTTP 服务前在共享 PostgreSQL 咨询锁内自动执行幂等的 PostgreSQL 与 ClickHouse 迁移（失败则非零退出）。单机部署默认开启，支持单命令升级。分布式部署应保持 `false`，继续由 Helm pre-install/pre-upgrade Job 执行迁移。 |
| `OPENRUM_PUBLIC_DIR` | 否 | `/app/public` | 单应用进程 `/app/openrum-server` 托管的控制台静态资源目录。 |

## 数据库与队列

各服务连接 PostgreSQL、ClickHouse、Kafka 和 Redis 的地址。

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `POSTGRES_DSN` | 所有服务 | — | 控制面（账号、项目、规则）使用的 PostgreSQL 连接串。密码中的特殊字符需要 URL 编码。 |
| `CLICKHOUSE_DSN` | `all`、`api`、`consumer`、`worker`，以及启用 `OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED=true` 时的 `ingest` | — | 事件、聚合结果以及（启用存储压力保护时供 `ingest` 读取）磁盘容量探测使用的 ClickHouse 连接串，例如 `clickhouse://user:password@host:9000/openrum`。 |
| `CLICKHOUSE_TOPOLOGY` | 否 | `auto` | ClickHouse 拓扑。显式指定 standalone、replicated 或 shared 优先。`auto` 依次检查 `rum_events_local`（replicated）、已有非 Distributed 的 `rum_events` 引擎（shared 或 standalone）、匹配的集群（replicated）、SharedMergeTree 支持（shared），最后回退 standalone。 |
| `CLICKHOUSE_CLUSTER` | 否 | `openrum_cluster` | 当 `CLICKHOUSE_TOPOLOGY` 解析为 `replicated` 时，用于 `ON CLUSTER` DDL 与清理语句的集群名，仅允许字母、数字与下划线。 |
| `KAFKA_BROKERS` | `ingest`、`consumer`、`all` | — | 以逗号分隔的 Kafka broker 地址，供 `ingest` 与 `consumer` 连接。`api` 不再强依赖该变量，而是默认经由 `INGEST_BASE_URL` 向 `ingest` 转发测试事件。 |
| `KAFKA_EVENT_TOPIC` | 否 | `rum-events-v1` | 承载事件、从 Ingest 流向 Consumer 的 topic。 |
| `OPENRUM_KAFKA_RETENTION_DURATION` | 否 | `168h` | 你在 Kafka 事件 topic 上配置的保留期，至少 `1h`。用来估算 Consumer 还剩多少时间排空积压。 |
| `REDIS_ADDR` | `api`、`ingest`、`consumer`、`all` | — | Redis 地址（`host:port`），用于配额、状态和缓存。在 `worker` 上为可选配置，用于写入供控制台展示的 Worker 心跳。 |

## 监听与停止

各服务的监听地址，以及停止时等待的时间。

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `API_HTTP_ADDR` | 否 | `:8080` | API 服务的监听地址。 |
| `INGEST_HTTP_ADDR` | 否 | `:8081` | Ingest 服务的监听地址。 |
| `CONSUMER_HTTP_ADDR` | 否 | `:8082` | Consumer 服务的监听地址。 |
| `WORKER_HTTP_ADDR` | 否 | `:8083` | Worker 服务的监听地址。 |
| `ALL_HTTP_ADDR` | 否 | `:8080` | 单应用进程 `/app/openrum-server` 的统一监听地址（同时提供 `/`、`/api/*`、`/sdk/*`、`/ingest/*`、`/health/*` 与 `/metrics`）。 |
| `SHUTDOWN_TIMEOUT` | 否 | `10s` | 服务收到停止信号后，等待进行中任务完成的时间。正的时长，例如 `30s`。 |

## Ingest 与来源识别

Ingest 如何判断调用方是谁、访客来自哪里。

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `INGEST_TRUSTED_PROXIES` | 否 | 空 | 以逗号分隔的 CIDR 或地址，指明 Ingest 前面的代理。留空时限流按 socket 对端计数，共享代理后面的所有调用方会被算作同一个。填写后只读取来自这些对端的 `X-Forwarded-For`。切勿放宽到公网。 |
| `GEO_COUNTRY_HEADER` | 否 | 空 | 由边缘代理写入访客国家的 header，例如 `CF-IPCountry`。设置后，来自 `GEO_TRUSTED_PROXIES` 的请求优先使用它，而不是内置地址库。留空时由内置地址库解析国家。 |
| `GEO_TRUSTED_PROXIES` | 设置 `GEO_COUNTRY_HEADER` 时 | 空 | 以逗号分隔的 CIDR 或地址，只有它们转发的国家 header 才被信任。切勿放宽到公网。 |
| `GEO_IP_DATABASE_ENABLED` | 否 | `true` | 为 `true` 时，Ingest 用镜像内置的 DB-IP Lite Country 地址库，按 `INGEST_TRUSTED_PROXIES` 解析出的客户端地址查询访客国家；受信任的 `GEO_COUNTRY_HEADER` 仍然优先。运行时不联网下载。设为 `false` 后，除非受信任的请求头提供了国家，否则统一存为 `ZZ`。 |
| `GEO_IP_CITY_DATABASE_PATH` | 否 | 空 | 可选的 MaxMind MMDB 城市级 IP 数据库路径（如 GeoLite2-City 或 DB-IP City Lite），挂载到 Ingest 容器后即可解析访客城市与经纬度供实时地图精准定位。留空时无需下载外部文件，实时地图会自动按国家区域坐标展示。 |
| `INGEST_BASE_URL` | 否 | `PUBLIC_BASE_URL` + `/ingest` | `api` 向 `ingest` 内部端点转发控制台测试事件（避免 `api` 直连 Kafka）以及开发数据生成器使用的 Ingest 地址。推荐指向内网 Ingest 地址（例如 `http://ingest:8081/ingest`）。 |

## Consumer

把事件写入 ClickHouse 的服务的吞吐设置。

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `OPENRUM_CONSUMER_WORKERS` | 否 | `4` | 每个 Consumer 进程的并行写入数，取值 1 到 64。 |
| `OPENRUM_CONSUMER_FLUSH_INTERVAL` | 否 | `10ms` | 写入进程把未满的批次刷入 ClickHouse 的间隔，取值 `1ms` 到 `1s`。 |
| `OPENRUM_CONSUMER_MAX_BATCH_ROWS` | 否 | `10000` | 共享写入进程单次写入 ClickHouse 的最大行数，取值 100 到 100000。 |
| `OPENRUM_CONSUMER_WORKER_BATCH_ROWS` | 否 | `500` | 每个写入进程合并多条 Kafka 消息、凑够多少行后再提交，取值 1 到 `OPENRUM_CONSUMER_MAX_BATCH_ROWS`。 |
| `OPENRUM_CONSUMER_WORKER_LINGER` | 否 | `100ms` | 写入进程拿到第一条消息后继续合并后续消息的最长时间，取值 `0s`（逐条处理）到 `1s`。 |
| `OPENRUM_CONSUMER_PARALLEL_VIEWS` | 否 | `true` | 让一次写入触发的 ClickHouse 物化视图并行执行。如果大量写入时控制台查询变慢，可设为 `false`。 |

## 默认保留期

实例级的数据保留默认值。管理员可以在控制台修改未锁定的项；用环境变量设置后该项即被锁定。

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `OPENRUM_DEFAULT_RAW_RETENTION_DAYS` | 否 | `14` | 原始事件的保留天数，取值 1 到 90。 |
| `OPENRUM_DEFAULT_AGGREGATE_RETENTION_DAYS` | 否 | `90` | 聚合数据的保留天数，取值 1 到 730。 |
| `OPENRUM_DEFAULT_SOURCEMAP_RETENTION_DAYS` | 否 | `0` | Source Map 文件的保留天数，取值 0 到 3650。`0` 表示随 Release 一起删除。 |
| `OPENRUM_DEFAULT_REPLAY_RETENTION_DAYS` | 否 | `14` | 对象存储中 Session Replay 分片的保留天数，取值 1 到 90。 |

## 邮件（SMTP）

可选，用于发送成员邀请、找回密码、开放注册邮箱验证和测试邮件。设置 `SMTP_HOST` 即在部署里配置；留空则可以在控制台（**系统设置 → 邮件服务**）里配置。部署里设置后，控制台只读显示。

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `SMTP_HOST` | 否 | 空 | 邮件服务器主机名，不带协议和端口。留空表示部署里没有配置邮件服务器，此时其他 `SMTP_*` 也必须为空。 |
| `SMTP_PORT` | 否 | `587`；`tls` 为 `465`，`none` 为 `25` | 服务器端口，取值 1 到 65535。 |
| `SMTP_SECURITY` | 否 | `starttls` | `starttls` 先建立普通连接再升级加密，服务器不支持时会拒绝继续；`tls` 从连接开始就加密（SMTPS）；`none` 不加密，只用于可信的内网中继，且不能填写凭据。 |
| `SMTP_USERNAME` | 否 | 空 | 邮件服务器的账号。需与 `SMTP_PASSWORD` 同时设置；不需要登录的中继，两者都留空。 |
| `SMTP_PASSWORD` | 否 | 空 | 密码或服务商提供的 SMTP 专用密码。放进运行时 Secret，不要写进 values 文件。 |
| `SMTP_FROM` | 设置 `SMTP_HOST` 时 | — | 发件人地址，例如 `no-reply@example.com` 或 `OpenRUM <no-reply@example.com>`。使用你控制的域名，并为它配置 SPF 和 DKIM。 |

## 认证与开放注册

可选，通过部署环境变量预配置开放注册开关和外部登录提供者（Google、GitHub、LDAP、OIDC）。留空则保持默认本地邮箱密码登录，并可在控制台（**系统设置 → 认证与访问**）配置。首次初始化仍会先创建本地 Instance Owner 管理员；这里配置的项立即生效并在控制台以只读方式展示。

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `OPENRUM_AUTH_ALLOW_SIGNUP` | 否 | 空 | 可选，`true` 或 `false`，由部署环境锁定开放注册开关。留空则由控制台管理（默认关闭）。 |
| `OPENRUM_AUTH_GOOGLE_CLIENT_ID` | 否 | 空 | Google OAuth Client ID。设置后即启用并锁定控制台中的 `google` 登录方式。 |
| `OPENRUM_AUTH_GOOGLE_CLIENT_SECRET` | 设置 `OPENRUM_AUTH_GOOGLE_CLIENT_ID` 时必填 | 空 | Google OAuth Client Secret。请放在运行时 Secret 中。 |
| `OPENRUM_AUTH_GOOGLE_LABEL` | 否 | `Google` | 部署预配置的 Google 登录按钮显示名称。 |
| `OPENRUM_AUTH_GITHUB_CLIENT_ID` | 否 | 空 | GitHub OAuth Client ID。设置后即启用并锁定控制台中的 `github` 登录方式。 |
| `OPENRUM_AUTH_GITHUB_CLIENT_SECRET` | 设置 `OPENRUM_AUTH_GITHUB_CLIENT_ID` 时必填 | 空 | GitHub OAuth Client Secret。请放在运行时 Secret 中。 |
| `OPENRUM_AUTH_GITHUB_LABEL` | 否 | `GitHub` | 部署预配置的 GitHub 登录按钮显示名称。 |
| `OPENRUM_AUTH_LDAP_URL` | 否 | 空 | LDAP 服务器地址（`ldaps://host:636` 或通过 StartTLS 升级的 `ldap://host:389`）。设置后即启用并锁定 `ldap` 登录方式。 |
| `OPENRUM_AUTH_LDAP_BASE_DN` | 设置 `OPENRUM_AUTH_LDAP_URL` 时必填 | 空 | LDAP 搜索 Base DN，例如 `dc=example,dc=com`。 |
| `OPENRUM_AUTH_LDAP_BIND_DN` | 设置 `OPENRUM_AUTH_LDAP_URL` 时必填 | 空 | 用于搜索用户的只读 LDAP Bind DN。 |
| `OPENRUM_AUTH_LDAP_BIND_PASSWORD` | 设置 `OPENRUM_AUTH_LDAP_URL` 时必填 | 空 | `OPENRUM_AUTH_LDAP_BIND_DN` 的密码。请放在运行时 Secret 中。 |
| `OPENRUM_AUTH_LDAP_LABEL` | 否 | `LDAP` | 部署预配置的 LDAP 登录方式显示名称。 |
| `OPENRUM_AUTH_LDAP_USER_FILTER` | 否 | `(uid={username})` | 包含 `{username}` 占位符的 LDAP 用户搜索过滤器。 |
| `OPENRUM_AUTH_LDAP_ID_ATTRIBUTE` | 否 | `entryUUID` | 用作用户稳定唯一标识的目录属性（例如 `entryUUID`、`objectGUID` 或 `uid`）。 |
| `OPENRUM_AUTH_LDAP_EMAIL_ATTRIBUTE` | 否 | `mail` | 保存用户邮箱地址的目录属性。 |
| `OPENRUM_AUTH_LDAP_NAME_ATTRIBUTE` | 否 | `displayName` | 可选，保存用户显示名称的目录属性。 |
| `OPENRUM_AUTH_LDAP_CA_CERT` | 否 | 空 | 可选，校验 LDAP 服务器证书时信任的 PEM 格式 CA 证书。 |
| `OPENRUM_AUTH_OIDC_ID` | 否 | `oidc` | 单组平铺 OIDC 配置的提供者 ID（小写字母、数字和连字符）。 |
| `OPENRUM_AUTH_OIDC_LABEL` | 否 | `OIDC` | 单组平铺 OIDC 提供者的显示名称。 |
| `OPENRUM_AUTH_OIDC_ISSUER_URL` | 否 | 空 | 单个通用 OIDC 提供者的 HTTPS Issuer URL。设置后即启用并锁定该提供者。 |
| `OPENRUM_AUTH_OIDC_CLIENT_ID` | 设置 `OPENRUM_AUTH_OIDC_ISSUER_URL` 时必填 | 空 | 单组平铺 OIDC 提供者的 Client ID。 |
| `OPENRUM_AUTH_OIDC_CLIENT_SECRET` | 设置 `OPENRUM_AUTH_OIDC_ISSUER_URL` 时必填 | 空 | 单组平铺 OIDC 提供者的 Client Secret。请放在运行时 Secret 中。 |
| `OPENRUM_AUTH_OIDC_PROVIDERS` | 否 | 空 | 可选，多组通用 OIDC 提供者的 JSON 数组（`[{id, label, issuerUrl, clientId, clientSecret}]`）。包含密钥，请放在运行时 Secret 中。 |
| `OPENRUM_AUTH_FEISHU_APP_ID` | 否 | 空 | 飞书 / Lark 企业自建应用的 App ID。设置后会预配置并锁定 `feishu` 登录提供者。 |
| `OPENRUM_AUTH_FEISHU_APP_SECRET` | 设置 `OPENRUM_AUTH_FEISHU_APP_ID` 时必填 | 空 | 飞书 / Lark 应用的 App Secret。请放在运行时 Secret 中。 |
| `OPENRUM_AUTH_FEISHU_REGION` | 否 | `feishu` | 飞书 / Lark 区域：`feishu`（中国版）或 `lark`（国际版）。 |
| `OPENRUM_AUTH_FEISHU_LABEL` | 否 | `Feishu` / `Lark` | 部署级飞书 / Lark 登录按钮的显示名称（`feishu` 区域默认 `Feishu`，`lark` 区域默认 `Lark`）。 |
| `OPENRUM_AUTH_DINGTALK_CLIENT_ID` | 否 | 空 | 钉钉企业内部应用的 Client ID（AppKey）。设置后会预配置并锁定 `dingtalk` 登录提供者。 |
| `OPENRUM_AUTH_DINGTALK_CLIENT_SECRET` | 设置 `OPENRUM_AUTH_DINGTALK_CLIENT_ID` 时必填 | 空 | 钉钉应用的 Client Secret（AppSecret）。请放在运行时 Secret 中。 |
| `OPENRUM_AUTH_DINGTALK_LABEL` | 否 | `DingTalk` | 部署级钉钉登录按钮的显示名称。 |
| `OPENRUM_AUTH_WECOM_CORP_ID` | 否 | 空 | 企业微信的企业 ID（CorpID）。设置后会预配置并锁定 `wecom` 登录提供者。 |
| `OPENRUM_AUTH_WECOM_AGENT_ID` | 设置 `OPENRUM_AUTH_WECOM_CORP_ID` 时必填 | 空 | 企业微信自建应用的 AgentID（纯数字）。 |
| `OPENRUM_AUTH_WECOM_CORP_SECRET` | 设置 `OPENRUM_AUTH_WECOM_CORP_ID` 时必填 | 空 | 企业微信应用的 CorpSecret。请放在运行时 Secret 中。 |
| `OPENRUM_AUTH_WECOM_LABEL` | 否 | `WeCom` | 部署级企业微信登录按钮的显示名称。 |

## 对象存储

可选，Source Map 与用户自定义头像上传需要。`OSS_*` 是同一组设置的旧名称，仅在 provider 为 `oss` 时生效。

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `OBJECT_STORAGE_PROVIDER` | 否 | 无 | `oss` 或 `s3`。留空表示不使用对象存储。只要设置了其他 `OBJECT_STORAGE_*`，就必须填写。 |
| `OBJECT_STORAGE_BUCKET` | 设置 provider 时 | — | Bucket 名称。 |
| `OBJECT_STORAGE_REGION` | 设置 provider 时 | — | Bucket 所在区域。 |
| `OBJECT_STORAGE_ENDPOINT` | 否 | provider 默认值 | 自定义端点，例如 MinIO 或兼容 S3 的服务。不含凭据的绝对 `http(s)` URL。生产环境必须是 HTTPS，并且是阿里云 OSS 域名或在端点白名单里。 |
| `OBJECT_STORAGE_FORCE_PATH_STYLE` | 否 | `s3` 且设置了端点时为 `true`，否则为 `false` | 使用路径风格寻址（`host/bucket`），而不是 `bucket.host`。多数自建的 S3 兼容服务需要 `true`。 |
| `OPENRUM_OBJECT_STORAGE_ENDPOINT_ALLOWLIST` | 否 | 空 | 生产环境允许作为端点的域名，以逗号分隔。阿里云 OSS 域名始终允许。 |
| `OPENRUM_OSS_ENDPOINT_ALLOWLIST` | 否 | 空 | `OPENRUM_OBJECT_STORAGE_ENDPOINT_ALLOWLIST` 的旧名称；两者都设置时以新名称为准。 |
| `AWS_ACCESS_KEY_ID` | 否 | — | `s3` provider 的 Access Key。需与 `AWS_SECRET_ACCESS_KEY` 同时设置；两者都为空时使用运行环境的 IAM 角色。 |
| `AWS_SECRET_ACCESS_KEY` | 否 | — | `s3` provider 的 Secret Key。需与 `AWS_ACCESS_KEY_ID` 同时设置。 |
| `AWS_SESSION_TOKEN` | 否 | 空 | 可选，使用 S3 临时凭证（例如 STS）时由 AWS SDK v2 默认环境凭证链读取的会话令牌，需与 `AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY` 搭配使用。 |
| `OSS_ACCESS_KEY_ID` | 否 | — | `oss` provider 的 Access Key。需与 `OSS_ACCESS_KEY_SECRET` 同时设置；两者都为空时使用运行环境的 RAM 角色。 |
| `OSS_ACCESS_KEY_SECRET` | 否 | — | `oss` provider 的 Secret Key。需与 `OSS_ACCESS_KEY_ID` 同时设置。 |
| `OSS_BUCKET` | 否 | — | `OBJECT_STORAGE_BUCKET` 的旧名称，provider 为 `oss` 时使用。设置任意 `OSS_*` 位置变量会自动选择 `oss`。 |
| `OSS_ENDPOINT` | 否 | — | `OBJECT_STORAGE_ENDPOINT` 的旧名称，provider 为 `oss` 时使用。 |
| `OSS_REGION` | 否 | — | `OBJECT_STORAGE_REGION` 的旧名称，provider 为 `oss` 时使用。 |
| `KUBERNETES_SERVICE_HOST` | 否 | — | Kubernetes 会在每个 Pod 里自动设置，不需要自己配置。它只用于让控制台把静态存储密钥标注为来自 Kubernetes Secret。 |

## 加密凭据

让控制台把通知渠道、对象存储、SMTP 邮件与外部认证提供商（OAuth、OIDC、LDAP）的凭据加密保存在 PostgreSQL 中，而不是全部放在运行时 Secret 里。

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `OPENRUM_ALLOW_MANAGED_SECRETS` | 否 | 自动（设置 `OPENRUM_MASTER_KEY` 时启用） | 控制台托管加密凭据的可选显式开关。留空时，只要配置了合法的 `OPENRUM_MASTER_KEY` 即自动启用；设为 `false` 可强制关闭（即使提供了主密钥）；设为 `true` 会在缺少 `OPENRUM_MASTER_KEY` 时直接拒绝启动。 |
| `OPENRUM_MASTER_KEY` | 启用托管凭据时 | — | 恰好 32 字节的 Base64 值，例如 `openssl rand -base64 32` 的输出。设置后即自动启用控制台托管凭据（通知渠道、对象存储、SMTP 邮件与 OAuth/OIDC/LDAP 外部登录），除非显式设置 `OPENRUM_ALLOW_MANAGED_SECRETS=false`。绝不存入 PostgreSQL；请妥善备份，丢失后已加密的凭据无法读取。 |
| `OPENRUM_MASTER_KEY_ID` | 否 | `v1` | 与每个加密值一起保存的标签，用来区分密钥版本，最长 32 个字符。 |

## 存储压力保护

ClickHouse 磁盘空间不足时的可选保护。比例必须满足：硬熔断 < 紧急采样 ≤ 恢复 < 提示。

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `OPENRUM_STORAGE_PRESSURE_GUARD_ENABLED` | 否 | `false` | 开启保护。默认关闭，因为部分托管 ClickHouse 不允许应用读取 `system.disks`。 |
| `OPENRUM_STORAGE_WARNING_FREE_RATIO` | 否 | `0.15` | 剩余空间低于该比例时提示存储压力。大于 0 且不超过 1。 |
| `OPENRUM_STORAGE_CRITICAL_FREE_RATIO` | 否 | `0.10` | 剩余空间低于该比例时启动紧急采样。 |
| `OPENRUM_STORAGE_HARD_STOP_FREE_RATIO` | 否 | `0.05` | 剩余空间低于该比例时，Ingest 停止接收事件。 |
| `OPENRUM_STORAGE_RECOVERY_FREE_RATIO` | 否 | `0.10` | 剩余空间恢复到该比例后，才会解除紧急采样和硬熔断。 |
| `OPENRUM_STORAGE_EMERGENCY_SAMPLE_RATE` | 否 | `0.10` | 保护生效期间下发给 Browser SDK 的采样上限，取值 0 到 1。 |
| `OPENRUM_STORAGE_POLL_INTERVAL` | 否 | `30s` | 检查 ClickHouse 磁盘容量的间隔，取值 `10s` 到 `10m`。 |
