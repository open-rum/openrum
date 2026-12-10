---
title: Kubernetes 与 Helm 参考
description: 生产 Kubernetes 部署的 Chart 资源、路由、扩缩容、安全与升级参考。
appliesTo: Alpha
---

Chart 以 `oci://ghcr.io/open-rum/charts/openrum` 发布，源码在 `deploy/helm/openrum`，它会部署 OpenRUM 的五个工作负载——`api`、`ingest`、`consumer`、`worker` 和 `web`——并带上滚动更新、健康探针、自动扩缩容和一个数据库迁移 Hook。新建 Kubernetes 实例时，请先看三步[生产部署](/zh/docs/getting-started/production-deployment/)指南，安装步骤只在那里写；本页只作为配置、安全和日常运营细节的 Chart 参考。

默认情况下它还会为这个 Release 运行一个单实例 Redis（见 [Redis：自带或外部](#redis自带或外部)）。它**不会**帮你创建 PostgreSQL、ClickHouse 或 Kafka，不会签发 TLS 证书，也不会创建它要读取的 Secret。这些都是前置条件。漏掉 Secret 或两个数据库会让安装直接失败；Kafka 主题（`rum-events-v1` 和 `rum-events-v1.dlq`）需要预先创建，或通过可选的 `kafkaInit.enabled: true` `pre-install` Hook 自动幂等创建，因为漏掉主题会导致安装成功但运行时丢事件。

## 前置要求

完整的前置要求表在[部署准备](/zh/docs/getting-started/production-deployment/)页。下面这几点能解释这个 Chart 的行为：

- **PostgreSQL、ClickHouse 和 Kafka 需要你自己提供。** Compose 拓扑只用于本地开发。生产环境请使用托管版或高可用的服务，并决定 Redis 用 Chart 自带的还是你自己的。在承接生产流量前用[容量规划](/zh/docs/self-hosting/capacity/)确定规格。各依赖分别存什么，见[外部依赖](/zh/docs/self-hosting/dependencies/)。
- **确保 Kafka 主题存在。** 生产者和消费者都设置了 `AllowAutoTopicCreation: false`，所以主题不存在是一个运行时故障，不会自动恢复。你可以提前手工创建 `rum-events-v1` 和 `rum-events-v1.dlq`，或在集群内 Kafka 无需额外客户端认证配置时启用 `kafkaInit.enabled: true` `pre-install` Hook 自动幂等创建。Ingest 只在 `acks=all` 之后才报告持久化接收成功。
- **先定好域名和 TLS 证书。** `config.appEnv: production` 会让所有服务在启动时拒绝非 HTTPS 的 `PUBLIC_BASE_URL`，而 `ingress.tls` 默认是空的，见[路由与 TLS](#路由与-tls)。
- **使用 Kubernetes 1.28 或更高版本。** Chart 声明了 `kubeVersion: ">=1.28.0-0"`，并使用 `autoscaling/v2` 和 `policy/v1`，因此不支持更旧的集群。

## Chart 与镜像

Chart 公开在 `oci://ghcr.io/open-rum/charts/openrum`，默认镜像是与之配套的 `ghcr.io/open-rum/openrum` 标签（Chart `{versions.openrum}` 对应 `{versions.openrum}`），同时提供 `linux/amd64` 和 `linux/arm64`。默认安装不需要源码，也不需要镜像仓库凭据。请始终固定 `--version`。

如果使用内网镜像仓库，在 values 文件中补上 `image.repository: registry.example.com/openrum` 和 `image.tag: "{versions.openrum}"`，版本应与 Chart 匹配。如果仓库是私有的，先在同一命名空间创建镜像拉取 Secret，再添加 `imagePullSecrets: [{ name: your-registry-secret }]`。Chart 会将其传给业务 Deployment、安装前的迁移 Job 和 Helm 测试 Pod。如果集群也无法拉取默认的 `busybox:1.37` 测试镜像，还需覆盖 `smokeTest.image`。

要运行修改过的源码，请在仓库根目录自行构建镜像并推送，然后在 values 文件里覆盖 `image.repository` 和 `image.tag`，不要修改 Chart 源文件。见[安装服务](/zh/docs/getting-started/production-deployment/install/)。

## 运行时 Secret

Chart 从不创建这个 Secret，只会引用 `config.existingSecret` 里的名字（默认 `openrum-runtime`）。**必须在 `helm install` 之前建好**，因为迁移 Job 是 `pre-install` Hook，要从里面读两个 DSN。Secret 不存在时，Release 会在任何工作负载被调度之前就失败。创建命令见[安装服务](/zh/docs/getting-started/production-deployment/install/)；也可以用 External Secrets 或 Sealed Secrets 这类密钥管理工具来创建，因为 Chart 只需要这个名字。

只有 `POSTGRES_DSN` 和 `CLICKHOUSE_DSN` 是必需的。其余所有键都以 `optional: true` 挂载，按需填写即可。

| Secret 键 | 是否必需 | 用途 |
| --- | --- | --- |
| `POSTGRES_DSN` | 是 | 控制平面数据库 |
| `CLICKHOUSE_DSN` | 是 | 事件存储 |
| `OPENRUM_MASTER_KEY` | 可选（放入即自动启用托管凭据） | 加密控制台保存的外部认证提供商（OAuth、OIDC、LDAP）、SMTP 邮件、对象存储与通知渠道凭据 |
| `OPENRUM_AUTH_*`（`GOOGLE_CLIENT_SECRET`、`GITHUB_CLIENT_SECRET`、`FEISHU_APP_SECRET`、`DINGTALK_CLIENT_SECRET`、`WECOM_CORP_SECRET`、`OIDC_CLIENT_SECRET`、`OIDC_PROVIDERS`、`LDAP_BIND_PASSWORD`） | 仅部署级外部登录需要（`config.auth.*`） | OAuth/OIDC Client Secret、多 OIDC JSON 或 LDAP 绑定密码，见 [Helm 配置](/zh/docs/self-hosting/helm-configuration/#登录方式与开放注册可选) |
| `SMTP_PASSWORD` | 仅部署级 SMTP 需要（`config.smtp.host` + `username`） | 邮件外发 SMTP 密码或应用专用密码 |
| `OSS_ACCESS_KEY_ID`、`OSS_ACCESS_KEY_SECRET` | 仅阿里云 OSS 需要 | Source Map Artifact 与用户头像存储 |
| `AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY`、`AWS_SESSION_TOKEN` | 仅 S3 兼容存储需要 | Source Map Artifact 与用户头像存储 |

如果你的密钥管理系统有自己的命名规范，键名可以在 `config.secretKeys` 下改。

`OPENRUM_MASTER_KEY` 必须是**恰好 32 字节**的 base64；长度不对会在启动时直接报错，而不是被忽略。只要 Secret 中包含 `OPENRUM_MASTER_KEY`，控制台托管凭据就会自动启用，除非你显式设置了 `config.managedSecrets.enabled: false`。未提供主密钥时，管理员在控制台保存托管凭据会收到 `503 MANAGED_SECRETS_REQUIRED`（或 `409 MANAGED_SECRETS_DISABLED`）。

## Values

把你的环境配置放在单独的 values 文件里，不要修改 Chart。按场景查看可直接复用的 `values.production.yaml` 与运行时 Secret 示例（登录与开放注册、SMTP、对象存储、Ingress/TLS、高可用与扩缩容），见 [Helm 配置](/zh/docs/self-hosting/helm-configuration/)；完整的权威键值清单见 [Helm values 参考](/zh/docs/reference/helm-values/)。

当开启 `ingress.enabled: true` 且填写了 `ingress.host` 时，`config.publicBaseURL` 可以留空，Chart 会自动推导为 `https://<ingress.host>`。仅在关闭 Ingress 或浏览器访问不同外部域名时才需要显式填写 `config.publicBaseURL`；在 `appEnv: production` 下它必须是绝对 HTTPS URL。

ClickHouse 拓扑通过 `config.clickhouse.topology`（`auto`、`standalone`、`replicated` 或 `shared`）和 `config.clickhouse.cluster`（默认 `openrum_cluster`）控制，并同步注入应用 ConfigMap 与 `pre-install,pre-upgrade` 迁移 Job。接入 ClickHouse Cloud 时可将拓扑设为 `shared`（或保持 `auto`），若受限于 `system.disks` 权限请关闭 `config.storagePressure.guardEnabled`；详见[ClickHouse 拓扑模式](/zh/docs/self-hosting/dependencies/#拓扑模式与云托管-clickhouse)。

ConfigMap 还会自动把 `INGEST_BASE_URL` 设为集群内的 `ingest` Service（`http://<release>-openrum-ingest/ingest`），让 `api` 通过内网 HTTP 转发控制台测试事件，无需直连 Kafka 或把 Kafka 纳入 `api` 就绪探针。

对象存储是可选的，但它是全有或全无：如果你填了 `endpoint`、`bucket`、`region` 中任意一项却把 `provider` 留空，所有 Pod 都会以 `OBJECT_STORAGE_PROVIDER is required when object storage fields are configured` 退出。要么把 `provider` 设为 `oss` 或 `s3`，要么整块留空。见[配置对象存储](/zh/docs/self-hosting/object-storage-setup/)。

完整的带注释列表是 [Helm values 参考](/zh/docs/reference/helm-values/)，由 `values.yaml` 生成。

### Redis：自带或外部

`redis.mode` 决定 Redis 从哪里来。OpenRUM 在 Redis 里存限流计数、登录节流、大盘缓存和连接进度。这些都不是事实来源，但 Redis 连不上时 API 和 Ingest 会报告未就绪，所以 Redis 的可用性就是它们的可用性。

| 模式 | Chart 做什么 | 适用场景 |
| --- | --- | --- |
| `bundled`（默认） | 以 StatefulSet 运行一个 Redis（`redis:7.2.16-alpine`），Service 名为 `<release>-openrum-redis`，并把 `REDIS_ADDR` 指向它 | 评估、小规模实例或首次安装 |
| `external` | 不创建 Redis，使用 `redis.external.address`（`host:port`） | 需要高可用的生产环境：使用单一地址、后台自动切换的托管 Redis |

自带 Redis 的默认设置：

- `--maxmemory 192mb`，内存上限 256 MiB，满了按最近最少使用淘汰，与 Compose 拓扑一致。
- 数据只在内存里，重启后为空。设置 `redis.bundled.persistence.enabled: true` 会加上 PersistentVolumeClaim 并开启 AOF 持久化。已有 StatefulSet 的卷模板不能修改，所以之后切换持久化需要先执行 `kubectl delete statefulset <release>-openrum-redis` 再升级；这些数据可以丢弃。
- 一条只允许本 Release 的 Pod 访问的 NetworkPolicy。只有集群网络插件支持 NetworkPolicy 时才生效。
- 使用私有镜像仓库时，同步镜像并设置 `redis.bundled.image.repository`。

自带 Redis 重启时，API 和 Ingest 会有几秒不可用。需要不停机维护时请用 `external`。OpenRUM 目前连接 Redis 不带密码和 TLS，也不支持 Sentinel 或 Cluster 模式，所以外部 Redis 必须能通过一个私网地址访问。

早期 Chart 版本的 `config.redisAddress` 已移除。values 文件里仍然设置它时，渲染会失败，并提示改用 `redis.external.address`。

## 安装与迁移

安装命令见[安装服务](/zh/docs/getting-started/production-deployment/install/)。它在你的集群里做的事：

`pre-install,pre-upgrade` Hook 会执行 `/app/migrate up all`——先 PostgreSQL 迁移，再 ClickHouse——Hook 权重是 `-5`，因此在任何工作负载启动之前 Schema 就已就位。它会重试两次（`migration.backoffLimit`），Job 的截止时间是 600 秒，但二进制自身还有一个两分钟的 context 超时，所以真正耗时很久的迁移会先撞上这个限制。

迁移器在整个过程中持有一个 PostgreSQL advisory lock，因此同时应用两个 Release 会串行执行，而不是互相竞争。

Job 的 `hook-delete-policy` 是 `before-hook-creation,hook-succeeded`，所以成功和失败的表现不同：

- **成功：** Job 一完成，Helm 就会删除它和它的 Pod。安装或升级成功后找不到迁移 Job 是正常的。要确认 Schema 版本，请改用[迁移如何执行](/zh/docs/self-hosting/upgrades/#迁移如何执行)里的查询。
- **失败：** Release 失败，Job 会保留到下一次安装或升级替换它为止，方便你排查：

```sh
kubectl -n openrum get jobs -l app.kubernetes.io/component=migration
kubectl -n openrum logs -l app.kubernetes.io/component=migration --tail=-1
```

迁移 Job 和 `helm test` Pod 会使用全局的 `nodeSelector`、`tolerations` 和 `affinity`，与应用调度到同一批节点。迁移 Job 的 requests 和 limits 由 `migration.resources` 设置。

## 验证发布结果

`helm test` 会运行一个 smoke-test Pod，通过 Service 请求 `api`、`ingest` 和 `web` 的存活端点，这验证的是集群内路由是否通，而不只是 Pod 是否 Ready。

四个 Go 服务（`api`、`ingest`、`consumer`、`worker`）都提供 `/health/ready`、`/health/live` 和 `/metrics`，Chart 会探测它们的 `/health/ready` 和 `/health/live`。`web` 容器里的 nginx 同样响应 `/health/ready`、`/health/live` 和 `/metrics` 桩，但 Chart 默认将 `web` 的就绪、存活和启动探针指向 `/`（`services.web.readyPath` / `livePath`）。就绪探针每 2 秒轮询一次，存活探针每 20 秒一次，启动探针允许 30 次失败、间隔 2 秒——也就是冷启动大约有一分钟的余量。

## 第一个管理员

安装完成后立即打开 `https://<你的域名>/setup`，按[首次使用与维护](/zh/docs/getting-started/production-deployment/first-run/)创建首位管理员。

`POST /api/v1/setup/bootstrap` 仅在数据库 `users` 表为空时开放，并通过 PostgreSQL 事务级咨询锁（advisory lock）串行化并发请求。一旦首个管理员创建完成，初始化入口便永久关闭，后续请求一律返回 `409 ALREADY_INITIALIZED`。

提交 `/setup` 后会自动进入 4 步**可选系统配置向导**（`/setup/optional`），涵盖 SMTP 邮件、对象存储、认证与访问（开放注册及 Google、GitHub、飞书 / Lark、钉钉、企业微信、多 OIDC、LDAP 外部登录）和默认数据保留期（原始事件 `14` 天 / 聚合指标 `90` 天 / Source Map `0`）。Helm 与控制台的分工如下：

- **仅控制台配置（无 Helm values）：** 未锁定状态下的实例默认保留期调整（另支持按项目覆盖原始事件保留天数）。
- **控制台或 Helm 二选一（`values.yaml` + Secret 优先并锁定只读）：** 出站 SMTP（`config.smtp`）、对象存储（`config.objectStorage`）、开放注册开关（`config.auth.allowSignup`）以及外部登录方式（`config.auth.*` + 运行时 Secret）。
- **向导内保存凭据的前置条件：** 需在 `openrum-runtime` Secret 中提供 32 字节 Base64 的 `OPENRUM_MASTER_KEY`，向导才能加密保存 SMTP、对象存储与 OAuth/OIDC/LDAP 凭据。完整环境变量见[配置参考](/zh/docs/reference/configuration/)。

## Chart 会创建哪些资源

| 资源 | 说明 |
| --- | --- |
| 5 个 Deployment | `maxUnavailable: 0`、`maxSurge: 1`、`minReadySeconds: 5` |
| 5 个 Service | 端口 `80`，转发到各容器端口 |
| Redis 的 StatefulSet、Service 和 NetworkPolicy | 仅在 `redis.mode: bundled` 时创建 |
| 1 个 ConfigMap | 非机密环境变量，其 checksum 会写进 Pod 注解 |
| 1 个 Ingress | 单域名，五条路径规则 |
| 3 个 HorizontalPodAutoscaler | 仅 `api`、`ingest`、`web` |
| PodDisruptionBudget | 仅为始终运行多于一个副本的服务创建（自动扩缩的服务按 HPA 的 `minReplicas` 判断） |
| 迁移 Job | 每个 Release 版本一个，作为安装/升级 Hook |
| Kafka Topic 初始化 Job | 可选（`kafkaInit.enabled: true`），作为权重 `-10` 的 `pre-install` Hook |
| ServiceMonitor、PrometheusRule | 默认都关闭 |

由于 ConfigMap 的 checksum 被注解到了每个 Pod 模板上，改动 `config` 下的值会自动触发 Pod 滚动更新。但改动被引用的 Secret **不会**——Kubernetes 没有等价的触发机制，所以轮换凭据时要显式执行 `kubectl rollout restart`。

## 路由与 TLS

Ingress 暴露一个域名和五条路径规则，按匹配精确度排列如下：

| 路径 | 匹配方式 | 服务 |
| --- | --- | --- |
| `/api` | Prefix | `api` |
| `/mcp` | Exact | `api`（远程 MCP 端点，`config.mcpEnabled` 为 `true` 时提供） |
| `/sdk` | Prefix | `api`（带版本号的 Browser SDK 脚本，仅 `<script>` 标签直引需要） |
| `/ingest` | Prefix | `ingest` |
| `/` | Prefix | `web`（Console） |

`/mcp` 是精确匹配：带斜杠的 `/mcp/` 及其下的任何路径都会落到 `/`，到达 Console 而不是 API。为 AI 工具配置地址时请使用 `https://<域名>/mcp`。

SDK 将事件发送到 `https://<域名>/ingest`。业务应用首选通过 npm 打包 `@openrum/browser`。若使用 `<script>`，从 `api` 的 `/sdk/browser/<版本>/openrum.min.js` 下载对应版本，并托管至自己的 CDN 或对象存储，使业务页面可在 OpenRUM 维护时继续加载脚本。也可在 `/sdk/*` 前配置 CDN 边缘缓存。如果 Ingress 前还有 CDN 或反向代理，见[前置已有反向代理](/zh/docs/self-hosting/reverse-proxy/)。

**TLS 默认没有配置。** `ingress.tls` 是一个空列表，Chart 既不申请也不引用任何证书。请在 ingress 上终止 TLS：用你自己管理的 Secret 填好 `ingress.tls`；如果你使用自动化的证书控制器，在 `ingress.annotations` 下加上签发者注解。在 `appEnv` 为 `production` 时把这一项留空，会得到一个对外宣称 HTTPS 基址、实际却跑在明文监听上的实例。

## 扩缩容

自动扩缩容默认对 `api`（2–8）、`ingest`（3–20）和 `web`（2–6）开启，CPU 目标除 ingest 是 65% 外都是 70%，扩容稳定窗口 30 秒，缩容 300 秒。

HPA 通过资源指标 API 读取 CPU，所以集群需要安装 [Metrics Server](https://github.com/kubernetes-sigs/metrics-server) 或其他提供 `metrics.k8s.io` 的组件。大多数托管集群自带；可用 `kubectl top pods -n openrum` 检查。没有它时，HPA 的目标显示为 `<unknown>`，永远不会扩缩，服务会一直停留在当前副本数。

`consumer` 和 `worker` 是刻意不自动扩缩的。消费者的吞吐受 Kafka 分区数和 ClickHouse 写入压力约束，所以要按实测的消费延迟来调整，而不是按 CPU——见 [Kafka](/zh/docs/self-hosting/dependencies/#kafka)。

`worker` 默认只有一个副本，因为它的八类后台任务扩展方式不同。告警评估通过 `pg_try_advisory_lock` 做主节点选举，所以永远只有一个副本在评估规则，其余副本在此循环上空转；其余队列/批处理循环（Source Map 堆栈映射、补传重映射、过期未完成上传清理、保留期清理、紧急清理、项目删除与项目数据清空）通过 PostgreSQL 和 ClickHouse 协作，因此增加 worker 换来的是任务吞吐和故障转移，而不是更快的告警评估。

HPA、副本数和中断预算如何配合：

- 服务开启自动扩缩后，Deployment 把副本数交给 HPA：`services.<name>.replicas` 不再生效，`helm upgrade` 会保留 HPA 当前扩到的副本数，而不是把它重置。全新安装时，或使用 `helm template` 和 GitOps 工具时，这个字段会被省略，由 HPA 把 Deployment 扩到 `minReplicas`。
- PodDisruptionBudget 默认使用 `maxUnavailable: 1`，无论 HPA 把服务扩到多少副本，节点排空时每个服务一次只驱逐一个 Pod。设置 `pdb.minAvailable` 可改用最少可用数，它优先于 `maxUnavailable`。只有服务始终运行多于一个 Pod 时才会生成中断预算，自动扩缩的服务按 HPA 的 `minReplicas` 判断，因为单个 Pod 上的中断预算会阻塞节点排空。

### 高可用

副本只有不在同一个节点上，才能扛住故障。默认情况下，每个可能运行多个 Pod 的服务都会带上两条 `topologySpreadConstraints`：一条按 `kubernetes.io/hostname`，一条按 `topology.kubernetes.io/zone`，都匹配该服务的 `app.kubernetes.io/component` 标签，`maxSkew: 1`、`whenUnsatisfiable: ScheduleAnyway`。调度器会尽量把 Pod 均匀分布到各节点和可用区，但在单节点或单可用区集群上仍能正常调度。可以在 `topologySpread` 下调整，或为单个服务替换：

```yaml title="values.production.yaml"
services:
  ingest:
    # 只替换 ingest 的默认打散规则。
    topologySpreadConstraints:
      - maxSkew: 1
        topologyKey: topology.kubernetes.io/zone
        whenUnsatisfiable: DoNotSchedule
        labelSelector:
          matchLabels:
            app.kubernetes.io/instance: openrum
            app.kubernetes.io/component: ingest
    # 只替换 ingest 的全局 affinity；{} 表示不使用。
    affinity: {}
```

高可用的其余部分在 Chart 之外：

- **Redis 必须使用外部实例。** 自带 Redis 只有一个 Pod，它重启时 API 和 Ingest 会报告未就绪。请使用 `redis.mode: external`，接入在单一地址后自动切换的托管 Redis，见 [Redis：自带或外部](#redis自带或外部)。
- **PostgreSQL、ClickHouse 和 Kafka** 需要各自的复制方案，见[外部依赖](/zh/docs/self-hosting/dependencies/)。
- **保持 Kafka 保留期一致。** `kafkaInit.retentionMs` 是 Hook 创建 Topic 时设置的 `retention.ms`，`config.kafkaRetentionDuration` 则告诉 OpenRUM Broker 保留事件多久，用来估算剩余的消费时间。两者默认一致（`604800000` 毫秒与 `168h`），修改时请一起改。对于自行创建的 Topic，把 `config.kafkaRetentionDuration` 设为它们的实际保留期。

## 默认的安全加固

Chart 创建的每个 Pod 都设置了 `runAsNonRoot` 和数字用户，丢弃全部 capabilities，`allowPrivilegeEscalation: false`，并使用 `RuntimeDefault` seccomp 配置。不同工作负载的细节如下：

| 工作负载 | 用户 | 根文件系统 | 可写路径 |
| --- | --- | --- | --- |
| `api`、`ingest`、`consumer`、`worker`、`web` | `65532`，`fsGroup: 65532` | 只读 | 挂在 `/tmp` 的 128 MiB `emptyDir`，Console 的 nginx 也用它 |
| 迁移 Job | `65532` | 只读 | 无 |
| `helm test` Pod | `65532` | 只读 | 无 |
| 自带 Redis | `999`（镜像内的 `redis` 用户），`fsGroup: 999` | 只读 | `/data` |
| Kafka Topic 初始化 Job | `1000`（`apache/kafka` 镜像的 `appuser`） | 可写，因为 Kafka CLI 会在 `/opt/kafka` 下写日志 | 镜像内路径 |

Topic 初始化 Pod 的安全上下文由 `kafkaInit.podSecurityContext` 设置；把 `kafkaInit.image` 换成用户不同的镜像时，请同时修改其中的用户。

正因为应用的根文件系统只读，任何期望在 `/tmp` 之外写入的自定义镜像都会陷入崩溃重启。在把 ingest 暴露到公网之前，请先看[威胁模型](/zh/docs/self-hosting/security/threat-model/)和[隐私](/zh/docs/self-hosting/security/privacy/)。

### 声明你的边缘，否则单 IP 限流会退化成一个总闸

Ingest 默认按 socket 对端限流，因为转发 header 是调用方自己写的：无条件相信它，等于让任何人随意铸造身份、彻底绕过限流器。而在 Ingress 后面，这个对端就是网关，于是所有调用方被压缩到同一个 1000 req/s 的桶里。正常总流量一旦超过阈值就会被随机拒绝，症状看起来只是偶发上报失败，而不像是限流。这是[速率限制](/zh/docs/product/rate-limits/#两层保护)中描述的两层保护里的认证前防护层。

把 `config.ingestTrustedProxies` 设为网关 Pod 所在的 CIDR，限流就会改按真实调用方计数：

```yaml
config:
  ingestTrustedProxies: 10.42.0.0/16
```

此后 `X-Forwarded-For` 会被读取，但仅限对端在该列表内的请求，且只取链条右端——也就是你的代理写入的那部分。调用方自行前置塞入的条目会被忽略。这个列表只填你真正在运行的代理：任何能匹配上的一方，都能自行决定被限流的身份。不要使用 `10.0.0.0/8` 这类覆盖整个集群的网段，否则其中任何 Pod 都能自行设定身份。

Ingress Controller 只能转交它收到的地址。如果前面还有云负载均衡，请确认 Controller 实际看到的是什么：

- **源地址转换（SNAT）。** 使用默认 `externalTrafficPolicy: Cluster` 的 `LoadBalancer` Service 会把客户端地址改写成节点地址，所有请求看起来都来自集群内部，限流又会变成共享一个桶。在 Controller 的 Service 上设置 `externalTrafficPolicy: Local` 可保留客户端地址，此后流量只会发往运行着 Controller Pod 的节点。
- **PROXY protocol。** 无法保留地址的四层负载均衡可以改用 PROXY protocol 传递地址。负载均衡和 Controller 两侧都要开启（ingress-nginx 在其 ConfigMap 中设置 `use-proxy-protocol: "true"`）；只开启一侧会让所有连接失败。
- **七层负载均衡**会追加自己的 `X-Forwarded-For` 条目。请把它们的地址段也加入 `config.ingestTrustedProxies`，并参阅[前置已有反向代理](/zh/docs/self-hosting/reverse-proxy/)。

## 这个 Chart 的局限

以下是真实存在的缺口，不是可以悄悄绕过的疏漏：

- **无法注入任意环境变量。** ConfigMap 模板的键列表是固定的，因此二进制支持但 Chart 没有渲染的配置——`SHUTDOWN_TIMEOUT`（默认 `10s`）、`OPENRUM_AUTO_MIGRATE`（Kubernetes 刻意保持 `false`，由 `pre-install,pre-upgrade` Job 承担迁移）、`OPENRUM_CONSUMER_WORKERS`（默认 `4`）、`OPENRUM_CONSUMER_FLUSH_INTERVAL`（默认 `10ms`）、实例默认保留期锁定变量（`OPENRUM_DEFAULT_RAW_RETENTION_DAYS`、`OPENRUM_DEFAULT_AGGREGATE_RETENTION_DAYS`、`OPENRUM_DEFAULT_SOURCEMAP_RETENTION_DAYS`，可在**系统设置 → 数据生命周期**调整）以及旧版 `OSS_*` / `OPENRUM_OSS_ENDPOINT_ALLOWLIST` 别名——无法通过 values 设置。要设置它们只能手动补丁 ConfigMap 或扩展模板。
- **`services.web.port` 实际上改不了。** Chart 把它接到了容器端口和探针上，但 Console 的 nginx 配置硬编码了 `listen 8080`。改了这个值会让 Pod 永远不就绪。
- **只有 Redis 可以自带。** PostgreSQL、ClickHouse 和 Kafka 存放必须保留的数据，Chart 不运行它们。自带的 Redis 是单实例，不是高可用方案。
- **监控集成需要手动开启，且依赖 Prometheus Operator。** `serviceMonitor` 和 `prometheusRules` 渲染的 CRD 必须已经存在于集群中。

## 升级与回滚

`helm upgrade` 会在新 Pod 滚动之前重新执行迁移 Hook。迁移在实践中是单向的：`/app/migrate down` 只接受 `postgres` 这一个目标，所以 `helm rollback` 能回退工作负载和配置，但**不会**回退 Schema。支持的操作顺序见[升级](/zh/docs/self-hosting/upgrades/)；在第一次生产升级之前，请先确认[备份与恢复](/zh/docs/self-hosting/backup-restore/)确实可用。

Secret 变更不会自动使应用重启。轮换 Secret 后需要安排一次滚动更新，例如 `kubectl -n openrum rollout restart deployment -l app.kubernetes.io/instance=openrum`。

发布之后出现问题，请从[故障排查](/zh/docs/self-hosting/troubleshooting/)开始。
