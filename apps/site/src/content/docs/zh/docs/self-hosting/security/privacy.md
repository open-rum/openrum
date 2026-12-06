---
title: 安全与隐私默认值
description: 采集边界、RBAC、CSRF 与密钥处理。
appliesTo: Alpha
---

## 采集边界

Browser SDK 默认排除 query、body、header、Cookie 与输入框原始值。疑似敏感字段会在浏览器侧清洗，ingest 还会再次校验有界 schema。HTTP Header 和请求/响应体是项目唯一可以按 API 单独开启的内容，参见[按 API 开启的 Header 与请求体采集](#按-api-开启的-header-与请求体采集)。

## 按 API 开启的 Header 与请求体采集

只有 Owner 或 Admin 在 **项目设置 → 数据管理 → API 头信息** 中指定某个 API 和要记录的内容后才会采集，默认全部关闭。请求体和响应体与 Header 分开选择，两个方向也各自独立。

- **凭证类 Header 无法采集。** 名字含 `auth`、`cookie`、`token`、`secret`、`password`、`session`、`csrf`、`signature`、`api-key` 的 Header，以及 `x-forwarded-for` 这类客户端地址 Header，保存规则时就会被拒绝，SDK 不会读取，归一化阶段也会再次移除。这一点不可配置。
- **由 Consumer 决定，而不是浏览器。** 写入 Key 是公开的，任何人都能提交带 Header 的事件。Consumer 只在项目规则为该方法和端点列出了某个 Header 时才保留它，其余一律丢弃；没有规则就什么都不存。
- **值会被脱敏并限长。** 邮箱、Bearer Token、JWT、银行卡号会被遮盖，同时应用项目自己的脱敏规则；每个值最多 256 个字符，每个方向最多 20 个 Header。
- **请求体与响应体按结构脱敏并截短。** 只读取文本、JSON 和表单，不读取文件、`FormData` 或流；超过 64 KB 的完全不采集，因为 JSON 必须完整才能按键名脱敏。JSON 和表单里名字含 `password`、`token`、`secret`、`authorization`、`cookie`、`session`、`csrf`、`signature`、`api-key`、`email`、`phone`、`card number`、`cvv`、`ssn` 的字段，值会被替换成 `[REDACTED]`；邮箱、Bearer Token、JWT 和银行卡号在任何位置都会被遮盖，项目自己的脱敏规则同样生效。保留内容最多 4 KB，被截断时会明确标注。浏览器先脱敏一次，Consumer 再脱敏一次。
- **自由文本无法完全清洗。** 正文可能带有任何模式都识别不了的个人信息，例如普通字段里的姓名或地址。只对确有需要的 API 开启请求体采集，并优先选择你自己控制的接口的响应一侧。
- **Header 与请求体在 3 天后自动删除**，比事件本身更短；存在期间项目内所有成员都可以查看。请只列出对排查有帮助、且不含个人信息的 Header。

自定义事件不要发送邮箱、手机号、支付信息、认证 Token 或自由文本。`setUser` 请使用不透明账号 ID。

## 认证与授权

认证使用服务端 Session、HttpOnly Cookie、同源 CSRF 校验与服务端 RBAC。Instance 角色与 Organization 角色分离。危险的 Instance 变更需要近期二次认证提升。

管理 API 不会回传 Secret。环境托管凭证只读；可选托管值使用外部主密钥做信封加密。审计记录包含 Request ID 与不含 body 的摘要。

## 产品版本检查

在 `OPENRUM_UPDATE_CHECK_ENABLED` 保持默认 `true` 时，API 会定期向 GitHub（`api.github.com`）查询是否有更新的 Product 版本（`v*`）以便实例 Owner / Admin 在控制台看到温和的升级提示，并在未设置 `OPENRUM_DOCS_URL` 时读取仓库主页以保持控制台文档链接有效。请求只携带标准 `Accept` 与 `User-Agent: openrum/<version>`，不会发送 Instance 地址、项目、事件或账号数据。结果缓存在进程内存与 Redis。隔离网络或策略禁止外联时，设置 `OPENRUM_UPDATE_CHECK_ENABLED=false`（或 Helm `config.updateCheckEnabled: false`），并可通过 `OPENRUM_DOCS_URL` 指定自建文档地址。离线或限流时静默降级，不会阻塞控制台。

## 头像与第三方请求

除了一处例外，Console 的所有资源都从你自己的 Instance 加载：这个例外是人们可以在 **Account** 里选择的生成头像。显示这类头像时，查看者的浏览器会请求公共服务 [DiceBear](https://www.dicebear.com/) 的 `https://api.dicebear.com`，因此 DiceBear 能看到查看者的 IP 地址和头像的随机种子。种子不是由姓名或邮箱派生的，请求也不带 Referer，所以不会泄露你的 Instance 地址。所用风格的许可证均为 CC0。

- 除此之外不会发送关于这个人的任何信息；保持默认首字母，或上传图片的人，不会引起对 DiceBear 的请求。
- DiceBear 的公共 API 对非商业用途免费，并要求商用者自建。OpenRUM 目前还不能指向你自建的实例，所以不允许任何第三方请求、或用于商业场景的 Instance，应让大家使用首字母或上传图片。
- 上传需要[配置对象存储](/zh/docs/self-hosting/object-storage-setup/)。图片在浏览器里裁成 256 像素的 PNG，由 API 检查并重新编码后存入私有 Bucket。只有本人和与其同属一个 Organization 的成员可以通过 API 读取。如果 Bucket 禁止删除，被替换的图片会留在 Bucket 里，但 Console 已无法访问。

## 自助注册的账号

Instance Owner 打开[开放注册](/zh/docs/product/members-and-accounts/#开放注册)后，邮箱注册会保存姓名、邮箱和加盐的 Argon2id 密码哈希。确认链接只保存哈希，链接一直没有被打开时，账号和链接会在 7 天后删除。确认邮件只通过你配置的 SMTP 服务器发出，不会经过其他地方。通过外部登录注册、被要求填写邮箱的人自己输入邮箱，OpenRUM 不验证它。注册页从不显示某个邮箱是否已注册。

## 对外暴露前

- 阅读[威胁模型](/zh/docs/self-hosting/security/threat-model/)
- 通过[漏洞报告](/zh/docs/self-hosting/security/vulnerability-reporting/)私下提交，不要发公开 Issue
- 终止 TLS，设置 `PUBLIC_BASE_URL`，并通过外部 Secret 注入凭据
