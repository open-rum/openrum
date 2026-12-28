export default {
  "请检查提供者 ID、显示名称、飞书应用区域和 App ID。":
    "Check the provider ID, display name, Lark region, and App ID.",
  "当前 API 实例可响应": "This API instance is responding.",
  元数据存储可连接: "Metadata storage is reachable.",
  事件存储可连接: "Event storage is reachable.",
  "{0} 不可连接，请检查服务状态与部署配置":
    "Cannot reach {0}. Check service health and deployment settings.",
  缓存与接入状态可连接: "Cache and ingestion status are available.",
  "缓存服务不可用，请检查 Redis": "Cache unavailable. Check Redis.",
  消费延迟采集将在维护任务阶段接入: "Consumer lag monitoring is not available yet.",
  "对象存储已由部署配置；凭证不会回显":
    "Object storage is configured at deployment. Credentials are hidden.",
  "可选能力未启用；核心监控不受影响":
    "Optional storage is disabled. Core monitoring is unaffected.",
  "最近 {0} 秒内收到进程心跳；后台任务结果需单独检查":
    "Worker heartbeat received within the last {0:second|seconds}. Check background job results separately.",
  "{0} 秒内未收到心跳；请检查 Worker 服务及 REDIS_ADDR":
    "No heartbeat for {0:second|seconds}. Check the worker service and REDIS_ADDR.",
  "无法检查 Worker 心跳；请先检查 Redis": "Cannot check the worker heartbeat. Check Redis first.",
  "容量来自 ClickHouse system.disks；Docker 部署时可能是虚拟磁盘，不代表宿主机剩余空间。占用及预留包含同盘其他数据，并非 OpenRUM 数据量":
    "Capacity comes from ClickHouse system.disks. In Docker, this may reflect a virtual disk rather than free space on the host. Used and reserved space includes other data on the same disk.",
  容量暂时无法读取: "Capacity is temporarily unavailable.",
  "容量探测失败；展示最近一次成功结果":
    "Capacity check failed. Showing the last successful reading.",
  "Alibaba OSS 默认区域 Endpoint": "Default regional endpoint for Alibaba OSS",
  "Amazon S3 默认区域 Endpoint": "Default regional endpoint for Amazon S3",
  "自定义 Endpoint": "Custom endpoint",
  "Client ID（AppKey）": "Client ID (AppKey)",
  "Client Secret（AppSecret）": "Client Secret (AppSecret)",
  "TLS / SSL（SMTPS）": "TLS / SSL (SMTPS)",
  "批准外部登录账号后，用户将以 Viewer 身份加入默认组织。其他组织的加入申请由对应组织审批。":
    "Approved external accounts join the default organization as Viewers. Other organizations review their own join requests.",
  无法加载待审批账号: "Could not load pending accounts",
  "请检查实例管理员权限和服务状态后重试。":
    "Check instance admin permissions and service status and try again.",
  "正在加载待审批账号…": "Loading pending accounts…",
  "暂无待审批账号。": "No accounts awaiting approval.",
  账号: "Account",
  登录来源: "Sign-in method",
  首次登录: "First sign-in",
  "批准 {0}": "Approve {0}",
  "正在批准…": "Approving…",
  批准: "Approve",
  "无法确认实例初始化时创建的组织，账号仍待审批。":
    "Could not identify the original organization. The account is still pending.",
  "无法批准账号，请稍后重试。": "Could not approve this account. Try again later.",
  实例运行概览: "Instance overview",
  "检查 OpenRUM 控制面、数据链路和依赖状态。页面不会显示连接串或凭证。":
    "Check the control plane, data pipeline and dependencies. Connection strings and credentials are hidden.",
  无法加载实例状态: "Could not load instance status",
  "确认当前账号拥有实例管理员权限，并检查 API 服务。":
    "Check your instance admin permissions and the API service.",
  实例摘要: "Instance summary",
  部署模式: "Deployment",
  "单机 / Compose": "Standalone / Compose",
  "启动于 {0}": "Started {0}",
  运行时间: "Uptime",
  "最近迁移 {0}": "Last migration {0}",
  迁移时间未知: "Migration time unknown",
  依赖健康: "Dependency health",
  "{0} 项异常": "{0} unhealthy",
  "{0} 项待确认": "{0} unconfirmed",
  "{0} 项正常": "{0} healthy",
  "{0} 项正常 · {1} 项异常 · {2} 项待确认": "{0} healthy · {1} unhealthy · {2} unconfirmed",
  发现新版本: "Update available",
  "当前运行 ": "Running ",
  "，发布于 {0}": ", released {0}",
  "。可查看发布说明并按升级指南操作。": ". Review the release notes and follow the upgrade guide.",
  "查看 Release Notes": "Release notes",
  升级指南: "Upgrade guide",
  忽略此版本: "Skip this version",
  依赖与服务: "Dependencies and services",
  "状态检查失败不会暴露内部地址或认证信息。":
    "Failed checks never reveal internal addresses or credentials.",
  需要处理: "Needs attention",
  部分待确认: "Some unconfirmed",
  运行正常: "Healthy",
  数据链路: "Data pipeline",
  "用于判断数据是否仍在持续进入和落盘。":
    "Check whether data is still arriving and being written to disk.",
  最新事件: "Latest event",
  暂无可用数据: "No data available",
  "Kafka 消费延迟": "Kafka consumer lag",
  尚未接入: "Not connected",
  失败维护任务: "Failed maintenance jobs",
  "{0} 个": "{0:item|items}",
  "在宿主机的 OpenRUM 部署目录（包含 .env.production 的目录）中执行：":
    "Run this on the host in the OpenRUM deployment directory containing .env.production:",
  "当前版本尚无升级脚本。请在宿主机的 OpenRUM 部署目录（包含 .env.production 的目录）中执行：":
    "This version has no upgrade script. Run this on the host in the OpenRUM deployment directory containing .env.production:",
  "升级前将检查版本兼容性与配置，并在线备份 PostgreSQL；检查未通过时不会更改现有部署。":
    "The upgrade checks compatibility and configuration and makes an online PostgreSQL backup. Failed checks leave the deployment unchanged.",
  "{0} · 已关闭自动检查": "{0} · Automatic checks off",
  "{0} · 暂时无法检查更新": "{0} · Cannot check for updates",
  "{0} · 已忽略 {1}": "{0} · Skipped {1}",
  "{0} · 发现新版本 {1}": "{0} · Version {1} available",
  "{0} · 已是最新": "{0} · Up to date",
  正常: "Healthy",
  异常: "Unhealthy",
  待确认: "Unconfirmed",
  容量正常: "Storage healthy",
  容量偏低: "Low storage",
  容量紧急: "Critical storage",
  "ClickHouse 所在磁盘": "ClickHouse disk",
  容量暂不可用: "Capacity unavailable",
  "可用 {0} / 总量 {1}": "{0} free of {1}",
  占用及预留: "Used and reserved",
  数据接入已暂停: "Ingestion paused",
  自动降采样已启用: "Automatic sampling reduction active",
  "Ingest 正在丢弃新上报，ClickHouse 降回 90% 以下后自动恢复。":
    "Ingest discards incoming data until ClickHouse disk usage falls below 90%.",
  "Browser SDK 采样率临时限制为 {0}%，达到 95% 后暂停数据接入。":
    "Browser SDK sampling is capped at {0}%. Ingestion pauses at 95% disk usage.",
  "{0} 天 {1} 小时": "{0}d {1}h",
  "Instance 审计日志": "Instance audit log",
  "追踪全局配置和危险操作。密码、Token 与 Secret 永不写入审计摘要。":
    "Review global configuration changes and sensitive actions. Audit summaries never include passwords, tokens or secrets.",
  "最近 100 条操作": "Last 100 actions",
  "按操作人、资源路径或 Request ID 搜索。": "Search by actor, resource path or Request ID.",
  搜索审计日志: "Search audit log",
  无法读取审计日志: "Could not load audit log",
  "确认实例管理员权限与 PostgreSQL 状态。":
    "Check instance admin permissions and PostgreSQL status.",
  操作人: "Actor",
  "没有匹配的审计记录。": "No matching audit entries.",
  "Google 账号与 Workspace": "Google accounts and Workspace",
  "GitHub 账号，没有已验证邮箱时登录后补填":
    "GitHub accounts. Add an email after sign-in if none is verified.",
  "企业目录，支持 LDAPS 和 StartTLS": "Enterprise directory with LDAPS and StartTLS",
  "通用 OIDC": "Generic OIDC",
  "连接企业 SSO，可添加多个提供者": "Connect one or more enterprise SSO providers",
  "支持飞书中国版与 Lark 国际版": "Supports Lark in China and internationally",
  通过钉钉企业内部应用授权登录: "Sign in through an internal DingTalk app",
  支持企业微信内授权和网页扫码登录: "Sign in within WeCom or scan a QR code online",
  搜索账号密码: "Search account password",
  "企业 OIDC": "Enterprise OIDC",
  "企业 LDAP": "Enterprise LDAP",
  "管理控制台登录方式。只有 Instance Owner 可以修改；本地 Owner 登录始终保留。":
    "Manage Console sign-in methods. Only the instance owner can make changes. Local owner sign-in is always available.",
  "登录方式已保存。": "Sign-in method saved.",
  "登录方式已停用。": "Sign-in method disabled.",
  "目录连接测试成功。请再用真实用户验证搜索过滤器。":
    "Directory connection successful. Verify the search filter with a real user.",
  需要启用加密托管: "Encrypted credential storage required",
  "可以选择卡片查看配置项。部署时设置 32 字节 Base64 的 OPENRUM_MASTER_KEY，重启 API 后即可在控制台保存并启用外部登录；也可以直接通过 ":
    "Select a card to view settings. Set OPENRUM_MASTER_KEY to a Base64-encoded 32-byte key and restart the API to manage external sign-in here. Alternatively, configure ",
  "环境变量预配置，无需启用托管。": "environment variables without enabling credential storage.",
  选择外部登录方式: "Select an external sign-in method",
  "选择卡片查看配置；只有保存并启用后，登录页才会显示该方式。":
    "Select a card to view settings. Only saved and enabled methods appear on the sign-in page.",
  "{0} 个已启用": "{0} enabled",
  "已配置 · 未启用": "Configured · Disabled",
  "选择 {0} 登录方式": "Select {0} sign-in",
  登录方式列表: "Sign-in methods",
  已配置方式: "Configured methods",
  "邮箱与 OpenRUM 密码 · 始终启用": "Email and OpenRUM password · Always enabled",
  环境变量: "Environment variable",
  配置登录方式: "Configure sign-in",
  环境变量管理: "Managed by environment variables",
  "由部署环境配置（只读）": "Configured at deployment (read-only)",
  "该登录方式通过部署环境变量预配置，控制台只读，无法在此修改或停用。如需变更，请更新部署配置并重启服务。":
    "Deployment variables control this sign-in method. To change or disable it, update the deployment configuration and restart the service.",
  控制台里保存的配置目前没有生效: "Saved Console settings are inactive",
  "部署环境变量优先级更高。移除对应的部署环境变量后，控制台保存的配置会重新生效。":
    "Deployment variables take precedence. Remove the corresponding variables to apply the saved Console settings.",
  "无法读取认证配置，请检查 API。": "Could not load authentication settings. Check the API.",
  "外部授权测试成功，未创建新账号。": "Authorization test passed. No account was created.",
  "外部授权测试失败，请检查配置。": "Authorization test failed. Check your settings.",
  "已取消授权测试。": "Authorization test canceled.",
  "授权测试已过期，请重新开始。": "Authorization test expired. Start again.",
  "提供者 ID": "Provider ID",
  "例如 company-sso": "e.g. company-sso",
  显示名称: "Display name",
  已通过部署环境变量设置: "Set by deployment variables",
  留空以保留现有密钥: "Leave blank to keep the current secret",
  输入密钥: "Enter secret",
  启用并在登录页展示: "Enable and show on the sign-in page",
  "操作失败，请检查配置与当前密码后重试。":
    "Check your settings and current password and try again.",
  保存配置: "Save settings",
  新建此类型的配置: "Add another configuration of this type",
  测试连接: "Test connection",
  "测试连接会打开提供者授权页；成功后返回此处，不创建用户账号。":
    "The test opens the provider’s authorization page and returns here on success without creating an account.",
  "应用标识为必填项。首次登录时，如果提供者没有返回邮箱，用户可手动补填。":
    "An app ID is required. If the provider omits the email address, the user can enter it on first sign-in.",
  确认认证配置操作: "Confirm authentication changes",
  "请重新验证 Instance Owner 身份。": "Verify your identity as instance owner again.",
  应用区域: "App region",
  "飞书（中国版）": "Lark (China)",
  "Lark（国际版）": "Lark (international)",
  回调地址: "Callback URL",
  "已复制回调地址。": "Callback URL copied.",
  "无法访问剪贴板，请手动复制回调地址。": "Clipboard unavailable. Copy the callback URL manually.",
  "在提供者的应用设置中登记此地址。": "Register this URL in the provider’s app settings.",
  "搜索账号 DN": "Search account DN",
  用户搜索过滤器: "User search filter",
  "稳定 ID 属性": "Stable ID attribute",
  "entryUUID 或 objectGUID": "entryUUID or objectGUID",
  邮箱属性: "Email attribute",
  显示名称属性: "Display name attribute",
  "自定义 CA 证书（PEM，可选）": "Custom CA certificate (PEM, optional)",
  "ldap:// 会先升级到 StartTLS；不会在明文连接上验证密码。":
    "ldap:// upgrades to StartTLS before authentication. Passwords are never verified over plaintext connections.",
  原始事件: "Raw events",
  "行为、错误、性能与 API 请求的逐条事件。":
    "Individual behavior, error, performance and API request events.",
  聚合指标: "Aggregated metrics",
  "趋势、分布、Issue 和 API 的分钟级聚合。":
    "Minute-level aggregates for trends, distributions, issues and APIs.",
  "0 表示跟随 Release 生命周期，不自动删除。":
    "Set to 0 to keep files for the lifetime of the release.",
  "请先选择一个 Project。": "Select a project first.",
  "统一管理 Instance 默认保留期，并在确认影响后逐月处理历史数据。":
    "Manage instance retention defaults and review the impact before processing historical data by month.",
  无法读取数据生命周期配置: "Could not load retention settings",
  "检查实例管理员权限和数据库连接。": "Check instance admin permissions and database connectivity.",
  "Project 策略与历史数据": "Project policies and historical data",
  "新项目采用创建时的实例默认保留期。已有项目的原始事件保留期保持不变。":
    "New projects use the instance default at creation. Existing projects keep their raw event retention period.",
  "选择 Project": "Select project",
  "预览只读取统计信息，不修改事件。": "Preview reads statistics without changing events.",
  "先保存策略，再决定是否处理历史数据":
    "Save the policy before deciding whether to apply it to historical data",
  "延长保留期无法恢复已删除的数据；缩短保留期会产生不可逆删除。历史清理按 Project、月份串行执行，并限制全局并发。":
    "Longer retention cannot restore deleted data. Shorter retention can permanently delete data. Cleanup runs sequentially by project and month with a global concurrency limit.",
  "估算中…": "Estimating…",
  生成历史影响预览: "Preview impact on historical data",
  确认修改数据生命周期: "Confirm retention changes",
  "该修改影响整个 Instance 的新数据。请重新验证 Instance Owner 身份。":
    "This affects new data across the instance. Verify your identity as instance owner again.",
  验证并保存: "Verify and save",
  默认数据保留策略已保存: "Default retention policy saved",
  "Instance 默认策略": "Instance defaults",
  "Deployment 锁定的字段需修改环境变量；其余字段保存后只影响新数据。":
    "Change deployment-locked fields through environment variables. Other changes apply only to new data.",
  天: "days",
  "缩短保留期不会自动删除历史数据，后续可在系统设置中预览并清理。":
    "Shorter retention does not automatically delete historical data. Preview and clean it up later in system settings.",
  保存默认策略: "Save defaults",
  内置默认: "Built-in default",
  "暂无可用 Project。": "No projects available.",
  "继承 Instance": "Inherit from instance",
  "跟随 Release": "Follow release",
  后台维护任务: "Background maintenance jobs",
  "正在运行的任务每 3 秒刷新。": "Running jobs refresh every 3 seconds.",
  无法读取维护任务: "Could not load maintenance jobs",
  "确认 API 与 PostgreSQL 可用后重试。":
    "Check that the API and PostgreSQL are available and try again.",
  "尚无历史数据维护任务。": "No historical maintenance jobs yet.",
  "原始 ": "Raw ",
  " 天 · 聚合": " days · Aggregated ",
  "任务进度 {0}%": "Job progress {0}%",
  " 批": " batches",
  确认处理历史数据: "Confirm historical data processing",
  "预览令牌在 ": "Preview token expires at ",
  "前有效，只能使用一次。": " and can only be used once.",
  包含不可逆删除: "Includes permanent deletion",
  只更新数据到期时间: "Only updates expiration dates",
  "影响 ": "Affects ",
  " 行，其中预计删除": " rows. Estimated deletions: ",
  " 行，共": " rows across ",
  "个按月步骤。": " monthly steps.",
  确认并创建任务: "Confirm and create job",
  "可查看实例内的全部用户、组织及其项目。本页仅供查看，成员与项目的变更请在对应组织中进行。":
    "Browse all users, organizations and projects in this instance. Manage members and projects within each organization.",
  所有用户: "All users",
  搜索用户: "Search users",
  按姓名或邮箱搜索: "Search by name or email",
  无法加载用户: "Could not load users",
  "没有符合条件的用户。": "No matching users.",
  "暂无用户。": "No users yet.",
  实例角色: "Instance role",
  普通用户: "Regular user",
  搜索组织或项目: "Search organizations or projects",
  "按组织或项目的名称、Slug 搜索": "Search by organization or project name or slug",
  无法加载组织: "Could not load organizations",
  "没有符合条件的组织或项目。": "No matching organizations or projects.",
  "暂无组织。": "No organizations yet.",
  默认组织: "Default organization",
  "STARTTLS（推荐）": "STARTTLS (recommended)",
  "先建立普通连接，再升级为加密连接。多数邮件服务商的提交端口是 587。":
    "Starts with a plain connection and upgrades to encryption. Most mail providers use port 587.",
  "连接一开始就加密。常见端口是 465。": "Encrypted from the start, typically on port 465.",
  不加密: "No encryption",
  "只用于你信任的内网中继；不加密时不能填写用户名和密码。":
    "Only use for trusted internal relays. Credentials require encryption.",
  "部署环境（SMTP_* 环境变量）": "Deployment (SMTP_* variables)",
  "控制台托管 · 加密保存": "Console-managed · Encrypted",
  "无法连接到邮件服务器，请检查地址、端口和网络出口。":
    "Cannot connect to the mail server. Check the address, port and outbound connectivity.",
  "加密连接失败。请检查加密方式与端口是否匹配，以及服务器证书是否可信。":
    "TLS connection failed. Check the encryption method, port and certificate trust.",
  "用户名或密码被服务器拒绝。多数服务商需要专用的 SMTP 密码或授权码，而不是登录密码。":
    "Credentials rejected. Most providers require a dedicated SMTP password or authorization code.",
  "服务器拒绝了发件人地址。发件人通常必须属于已验证的域名或与账号一致。":
    "Sender rejected. Use a verified domain or the account address.",
  "服务器拒绝了收件人地址。": "Recipient rejected.",
  "邮件内容在发送阶段被拒绝或中断。": "Message rejected or interrupted during delivery.",
  "实例用来发送邮件的 SMTP 服务器。告警邮件、成员邀请等功能都会使用它；不配置也不影响核心监控。":
    "The instance SMTP server sends alerts, invitations and other email. Core monitoring works without it.",
  无法读取邮件服务状态: "Could not load email service status",
  "检查实例管理员权限和 API 服务。": "Check instance admin permissions and API status.",
  尚未配置邮件服务: "Email service not configured",
  "现有的监控、问题和告警（飞书等渠道）都可正常使用。配置后，邮件相关功能才能发送邮件。":
    "Monitoring, issues and other alert channels such as Lark remain available. Configure SMTP to send email.",
  "部署环境已经配置了 SMTP，优先级更高。去掉部署里的 SMTP_* 设置后，控制台保存的配置会重新生效。":
    "Deployment SMTP settings take precedence. Remove SMTP_* variables to restore Console settings.",
  邮件服务配置已更新: "Email settings updated",
  邮件服务已启用: "Email service enabled",
  "可以点击“发送测试邮件”确认收件正常。": "Send a test email to confirm delivery.",
  已移除控制台保存的邮件服务配置: "Console email settings removed",
  确认移除邮件服务配置: "Remove email settings?",
  "移除后，邮件相关功能将无法发送邮件，直到重新配置。":
    "Email delivery will stop until you configure the service again.",
  移除配置: "Remove settings",
  当前邮件服务: "Current email service",
  "由控制台加密保存；更换后立即对所有副本生效。":
    "Encrypted in the Console. Changes apply immediately to all replicas.",
  "由部署环境配置；控制台只读，修改请更新部署里的 SMTP_* 设置。":
    "Read-only deployment settings. Update SMTP_* variables to make changes.",
  发送测试邮件: "Send test email",
  更换配置: "Replace settings",
  移除: "Remove",
  服务器: "Server",
  加密方式: "Encryption",
  发件人: "Sender",
  已设置: "Set",
  配置来源: "Configuration source",
  "测试邮件只会发送到你自己的账号邮箱，不能指定其他收件人。":
    "Test emails can only be sent to your account address.",
  无法发送测试邮件: "Could not send test email",
  "确认当前账号权限和会话后重试；连续点击会被限制在每 5 秒一次。":
    "Check your permissions and session. You can retry once every 5 seconds.",
  "需要先在部署环境启用控制台托管，才能保存":
    "Enable Console management in your deployment to save settings",
  请填写服务器地址: "Enter a server address",
  "端口需要是 1 到 65535 之间的数字": "Enter a port between 1 and 65535",
  请填写发件人地址: "Enter a sender address",
  不加密时不能使用用户名和密码: "Credentials require encryption",
  请填写密码: "Enter a password",
  "填写了密码，也需要填写用户名": "Enter a username with the password",
  配置邮件服务: "Configure email service",
  "保存前会先连接服务器并验证账号（不会发送邮件），通过后才保存。":
    "Settings are saved only after a successful connection and authentication test. No email is sent.",
  服务器地址: "Server address",
  "只填主机名，不要带 smtp:// 或端口。": "Hostname only, without smtp:// or port.",
  "可以写成 OpenRUM <no-reply@example.com>。需要是你控制的域名，并配置好 SPF 和 DKIM。":
    "For example, OpenRUM <no-reply@example.com>. Use a domain you control with SPF and DKIM configured.",
  "端口（可选）": "Port (optional)",
  留空使用: "Default: ",
  "用户名（可选）": "Username (optional)",
  "内网中继不需要认证时可以留空。": "Leave blank for an internal relay without authentication.",
  留空沿用当前密码: "Leave blank to keep the current password",
  "留空沿用当前密码；填写则替换。": "Enter a new password or leave blank to keep the current one.",
  "加密保存，保存后不会再次显示。多数服务商需要专用的 SMTP 密码或授权码。":
    "Stored encrypted and never displayed again. Most providers require a dedicated SMTP password or authorization code.",
  "保存需要重新验证 Instance Owner 身份，并写入审计日志。":
    "Saving requires instance owner verification and creates an audit entry.",
  "正在连接并保存…": "Connecting and saving…",
  验证连接并保存: "Verify and save",
  确认更换邮件服务配置: "Replace email settings?",
  确认保存邮件服务配置: "Save email settings?",
  "系统会先连接服务器并验证账号，通过后才保存。这一步不会发送邮件。":
    "Settings are saved only if connection and authentication succeed. No email is sent.",
  验证并应用配置: "Verify and apply",
  "保存失败，当前配置未改变": "Save failed. Current settings are unchanged.",
  测试邮件已发出: "Test email sent",
  你的账号邮箱: "your account email",
  "。邮件通常几秒内到达；没收到时请查看垃圾邮件箱。":
    ". Delivery usually takes a few seconds. Check your spam folder if it doesn’t arrive.",
  邮件服务验证失败: "Email verification failed",
  测试失败: "Test failed",
  "请检查配置后重试。": "Check your settings and try again.",
  "服务器返回：": "Server response: ",
  "要修改，请更新部署里的 ": "To make changes, update ",
  "（Helm 用户修改 values 并把密码放进运行时 Secret），然后重启服务。":
    " in the deployment and restart the service. For Helm, edit values and store the password in a runtime Secret.",
  控制台托管尚未启用: "Console management disabled",
  "在部署环境设置 32 字节 Base64 的 OPENRUM_MASTER_KEY 后，即可在这里保存配置。也可以直接在部署环境设置 SMTP_* 变量，不需要托管。":
    "Set OPENRUM_MASTER_KEY to a Base64-encoded 32-byte key in your deployment to save settings here. Alternatively, set SMTP_* variables directly.",
  腾讯企业邮箱: "Tencent Exmail",
  使用邮箱地址和客户端专用密码: "Use your email address and app password",
  阿里企业邮箱: "Alibaba Mail",
  使用邮箱地址和密码: "Use your email address and password",
  "用户名 resend，密码为 API Key": "Username resend, API key as password",
  "用户名 apikey，密码为 API Key": "Username apikey, API key as password",
  "email-smtp.<区域>.amazonaws.com": "email-smtp.<region>.amazonaws.com",
  "使用 SES 生成的 SMTP 凭据": "Use SMTP credentials generated by SES",
  需要应用专用密码: "App password required",
  常见服务商参数: "Common provider settings",
  具体以服务商文档为准: "Check provider documentation for details",
  服务商: "Provider",
  "端口 · 加密": "Port · Encryption",
  "验证码、告警这类系统邮件建议使用事务邮件服务（如上面的 Resend、SendGrid、SES），并为发件域名配置 SPF、DKIM 和 DMARC，否则邮件容易进入垃圾箱。":
    "For verification codes and alerts, use a transactional email provider such as Resend, SendGrid or SES. Configure SPF, DKIM and DMARC to reduce spam filtering.",
  清理旧数据: "Clean up old data",
  紧急存储恢复: "Emergency storage recovery",
  "空间不足时，OpenRUM 会推荐可安全删除的完整旧月份；释放到安全线后自动恢复数据接入。":
    "When space runs low, OpenRUM recommends complete past months to delete. Ingestion resumes automatically when usage returns to safe levels.",
  接入已暂停: "Ingestion paused",
  空间不足: "Low storage",
  当前安全: "Safe",
  正在清理旧数据: "Cleaning up old data",
  "已完成 ": "Processed ",
  " 个数据分区，完成后会重新检测空间。":
    " partitions. Storage will be checked again after cleanup.",
  正在重试: "Retrying",
  处理中: "Processing",
  "紧急清理进度 {0}%": "Emergency cleanup {0}% complete",
  预计释放: "Estimated space reclaimed",
  最近一次旧数据清理已完成: "Latest cleanup completed",
  "已处理 ": "Processed ",
  " 个数据分区，预计释放": " partitions. Estimated space reclaimed: ",
  "系统正在重新检测空间；低于 90% 后会自动恢复接入。":
    "Checking storage again. Ingestion resumes automatically below 90%.",
  "数据接入状态正常。": "Ingestion is healthy.",
  最近一次紧急清理未完成: "Latest emergency cleanup incomplete",
  "请重新生成方案；如果仍然失败，请先扩容 ClickHouse 磁盘。":
    "Generate a new plan. If it still fails, expand the ClickHouse disk first.",
  需要释放存储空间: "Free up storage",
  建议提前清理旧数据: "Consider cleaning up old data",
  "当前已用 ": "Current usage: ",
  "%。系统只会选择已经结束超过 24 小时的完整自然月，不会删除 ClickHouse 文件、近期数据或仍在进行的本月数据。":
    "%. Only complete calendar months that ended over 24 hours ago are eligible. Cleanup never removes ClickHouse files, recent data or the current month.",
  当前不需要紧急清理: "No emergency cleanup needed",
  "暂时无法读取容量；系统不会在容量未知时执行删除。":
    "Capacity unavailable. Deletion is disabled until capacity is known.",
  "ClickHouse 已用 {0}%，达到 85% 后这里会提供清理方案。":
    "ClickHouse usage is {0}%. Cleanup plans become available at 85%.",
  暂时无法生成安全清理方案: "Cannot generate a safe cleanup plan",
  "删除不可恢复；普通的保留期修改仍在下方单独管理。":
    "Deletion is permanent. Manage standard retention separately below.",
  "正在计算…": "Calculating…",
  生成推荐清理方案: "Generate recommended plan",
  确认清理旧数据: "Confirm cleanup",
  "这是不可恢复的操作。系统会逐个删除下列完整月份，并持续显示进度。":
    "This action is permanent. The following months will be deleted in sequence, with progress shown throughout.",
  当前使用率: "Current usage",
  清理后预计: "Estimated after cleanup",
  "这些旧数据不足以降到 85%": "Cleanup will not reduce usage to 85%",
  "清理仍会释放空间，但完成后可能继续暂停接入；请同时准备扩容磁盘。":
    "Cleanup will free space, but ingestion may remain paused. Plan to expand the disk as well.",
  月份: "Month",
  "输入“": "Type “",
  "”确认": "” to confirm",
  "需要 Instance Owner 确认": "Instance owner confirmation required",
  "你可以查看方案，但不能执行不可恢复的数据删除。":
    "You can view the plan but cannot permanently delete data.",
  "正在创建任务…": "Creating job…",
  确认并开始清理: "Confirm and start cleanup",
  "{0} 年 {1} 月": "{0}-{1}",
  控制台托管: "Console-managed",
  写入诊断对象: "Write diagnostic object",
  读取并校验内容: "Read and verify contents",
  删除诊断对象: "Delete diagnostic object",
  创建分片上传: "Start multipart upload",
  取消分片上传: "Abort multipart upload",
  "凭据无效或未正确提供。请检查 Access Key / Secret，或确认运行时 RAM / IAM 角色已绑定。":
    "Missing or invalid credentials. Check your access key and secret or the runtime RAM/IAM role.",
  "当前身份缺少诊断前缀的读写权限，请检查 Bucket 访问策略。":
    "Read and write access to the diagnostic prefix is required. Check the bucket policy.",
  "Bucket 不存在，或当前身份无法访问。": "Bucket missing or inaccessible.",
  "连接对象存储超时，请检查网络出口、Endpoint 和安全组。":
    "Storage connection timed out. Check outbound access, endpoint and security groups.",
  "写入后读取的内容不一致。": "Read data differs from written data.",
  "测试对象未能删除，请检查 DeleteObject 权限并清理诊断前缀。":
    "Could not delete the test object. Check DeleteObject permission and clean up the diagnostic prefix.",
  "当前 Endpoint 与所选 Provider 的签名或寻址方式不兼容，请检查 Provider 和 Path-style 设置。":
    "Incompatible signing or addressing method. Check provider and path-style settings.",
  "对象存储参数不合法，请检查 Bucket 名称和 Endpoint 格式。":
    "Invalid storage parameters. Check bucket name and endpoint format.",
  "无法连接对象存储，请检查 Endpoint、端口、TLS 协议和网络出口。":
    "Cannot connect to storage. Check endpoint, port, TLS and outbound access.",
  "使用阿里云 OSS 原生协议；标准公网 Endpoint 可根据 Region 自动解析。":
    "Uses native Alibaba Cloud OSS. Standard public endpoints are inferred from the region.",
  "使用 AWS Signature V4；标准区域 Endpoint 可以留空。":
    "Uses AWS Signature V4. Leave the endpoint blank for standard regions.",
  "留空使用 AWS 默认 Endpoint": "Leave blank for the default AWS endpoint",
  "通过 R2 的 S3-compatible Endpoint 连接。": "Connect through the R2 S3-compatible endpoint.",
  "连接自托管 MinIO；默认启用 Path-style 寻址。":
    "Connect to self-hosted MinIO with path-style addressing enabled by default.",
  "其他 S3-compatible": "Other S3-compatible",
  "适用于 Ceph 及其他兼容 AWS Signature V4 的对象存储。":
    "For Ceph and other stores supporting AWS Signature V4.",
  "存放 Source Map 等构建产物。所有项目共用这一个存储，不配置也不影响核心监控。":
    "Shared storage for source maps and other build artifacts across projects. Core monitoring works without it.",
  无法读取对象存储状态: "Could not load object storage status",
  "PV、UV、行为、错误、性能、API 监控和告警都可正常使用；只有 Source Map 源码还原需要对象存储。":
    "Page views, visitors, behavior, errors, performance, API monitoring and alerts remain available. Only source map resolution requires object storage.",
  对象存储配置已更新: "Object storage settings updated",
  对象存储已启用: "Object storage enabled",
  "约 30 秒内同步到所有 API 和 Worker 副本。":
    "All API and worker replicas update within about 30 seconds.",
  当前存储: "Current storage",
  "由控制台加密保存；更换后约 30 秒同步到所有副本。":
    "Encrypted in the Console. All replicas update in about 30 seconds.",
  "由部署环境配置（环境变量或运行时角色）；控制台不会显示密钥。":
    "Configured through deployment variables or runtime roles. Keys stay hidden.",
  凭证: "Credentials",
  已存储: "Stored",
  "{0} 个 Source Map": "{0:source map|source maps}",
  当前凭证没有删除权限: "Current credentials cannot delete objects",
  "要在控制台更换配置，需在部署环境设置 32 字节 Base64 的 ":
    "To edit settings here, set a Base64-encoded 32-byte key in ",
  "；否则请修改部署环境变量。": ". Otherwise, update deployment variables.",
  无法启动测试: "Could not start test",
  "确认当前账号权限和会话后重试。": "Check your permissions and session and try again.",
  "请填写 Region 和 Bucket": "Enter a region and bucket",
  "{0} 需要填写 Endpoint": "{0} requires an endpoint",
  "Access Key ID 和 Secret 需要一起填写": "Provide both access key ID and secret",
  请填写访问凭证: "Enter access credentials",
  "请确认更换 Bucket 的影响": "Confirm the impact of changing buckets",
  配置对象存储: "Configure object storage",
  "保存前会先用新配置测试写入和读取，通过后才替换当前配置。":
    "New settings replace the current ones only after a successful read and write test.",
  "选择服务商并填写连接信息。保存前会先测试写入和读取。":
    "Choose a provider and enter connection details. Reads and writes are tested before saving.",
  "在部署环境设置 32 字节 Base64 的 OPENRUM_MASTER_KEY 后，即可在这里保存配置。你仍可先查看各服务商需要的配置项。":
    "Set OPENRUM_MASTER_KEY to a Base64-encoded 32-byte key to save settings here. You can still review each provider’s requirements.",
  "1. 服务商": "1. Provider",
  "2. 连接信息": "2. Connection",
  "不带 oss- 前缀，例如 Endpoint oss-ap-southeast-1 对应 ap-southeast-1。":
    "Omit the oss- prefix. For oss-ap-southeast-1, enter ap-southeast-1.",
  "Cloudflare R2 请填写 auto。": "Enter auto for Cloudflare R2.",
  "MinIO 不校验地域，填写 us-east-1 即可。": "MinIO ignores regions. Enter us-east-1.",
  "需要先在服务商控制台创建；建议设为私有。":
    "Create the bucket with your provider first. Private access is recommended.",
  "此服务商需要完整的 HTTPS Endpoint。": "This provider requires a full HTTPS endpoint.",
  "留空时根据 Region 使用服务商默认的公网 Endpoint。":
    "Leave blank for the provider’s default public endpoint for this region.",
  "Path-style 寻址": "Path-style addressing",
  "MinIO、Ceph 和部分兼容服务需要开启。": "Required for MinIO, Ceph and some compatible services.",
  "3. 访问凭证": "3. Credentials",
  "留空沿用当前凭证（{0}）；填写则替换。":
    "Leave blank to keep current credentials ({0}) or enter replacements.",
  "加密保存，保存后不会再次显示 Secret。需要读、写权限；删除权限可选。":
    "Secrets are encrypted and never displayed again. Read and write permissions are required. Delete permission is optional.",
  留空沿用当前凭证: "Leave blank to keep current credentials",
  "更换 Bucket 后，已上传的 Source Map 将无法读取":
    "Changing buckets makes existing source maps inaccessible",
  "当前 Bucket 中有 ": "The current bucket contains ",
  " 个 Source Map。OpenRUM 只记录文件路径、不记录所在 Bucket，切换后旧版本的错误无法再还原，删除时也清不掉旧 Bucket 中的文件。需要保留时，请先把 projects/ 下的文件原样复制到新 Bucket，或切换后在 CI 中重新上传。":
    " source maps. OpenRUM stores paths only. After switching, older errors cannot be resolved and deleting files will leave copies in the old bucket. To keep them, copy projects/ unchanged to the new bucket first or upload again from CI afterward.",
  "我了解影响，继续更换 Bucket": "I understand the impact and want to change buckets",
  "正在测试并保存…": "Testing and saving…",
  测试连接并保存: "Test connection and save",
  确认更换对象存储配置: "Replace object storage settings?",
  确认保存对象存储配置: "Save object storage settings?",
  "系统会先用新配置写入并读取一个测试文件，通过后才替换当前配置。":
    "New settings replace the current ones only after writing and reading a test file successfully.",
  测试并应用配置: "Test and apply",
  "上传和堆栈还原不受影响，可以继续使用。删除 Source Map、Release 或项目时，存储桶中已上传的 Source Map 文件会保留，需要自行清理或配置生命周期规则。需要自动清理时，请为该凭证添加 DeleteObject 权限。":
    "Uploads and stack trace resolution still work. Deleting source maps, releases or projects leaves files in the bucket. Clean them up manually, configure lifecycle rules or grant DeleteObject for automatic cleanup.",
  "删除被拒绝。{0}": "Deletion denied. {0}",
  "删除测试文件时失败，可能是网络波动，可以稍后重新测试。":
    "Could not delete the test file. Check your connection and retry later.",
  "创建分片上传被拒绝。大于 8 MiB 的 Source Map 将无法上传，8 MiB 及以下的文件不受影响。请为该凭证授予分片上传所需的写入权限（S3 / MinIO / OSS 均包含在 PutObject 中）。":
    "Multipart upload denied. Source maps larger than 8 MiB cannot be uploaded. Smaller files and files exactly 8 MiB are unaffected. Grant multipart write access (PutObject on S3, MinIO and OSS).",
  "创建分片上传失败。大于 8 MiB 的 Source Map 可能无法上传，请确认对象存储支持 S3 或 OSS 分片上传接口。":
    "Could not start multipart upload. Source maps over 8 MiB may fail. Check support for S3 or OSS multipart uploads.",
  "取消分片上传被拒绝。上传和堆栈还原不受影响，但中断的上传无法自动清理，已上传的分片会继续占用存储空间。请为该凭证添加 AbortMultipartUpload 权限，或为 Bucket 配置清理未完成分片上传的生命周期规则。":
    "Abort denied. Uploads and stack resolution still work, but incomplete uploads consume space. Grant AbortMultipartUpload or configure a lifecycle rule to remove incomplete uploads.",
  "取消分片上传失败，可能是网络波动，可以稍后重新测试。":
    "Could not abort multipart upload. Check your connection and retry later.",
  "对象存储测试失败，请检查部署配置和服务日志。":
    "Object storage test failed. Check deployment settings and service logs.",
  "可以使用，但当前凭证权限不完整": "Usable with limited permissions",
  "可以使用，但部分检查未通过": "Usable with some failed checks",
  "写入和读取正常。": "Reads and writes successful.",
  "测试文件可能留在 ": "A test file may remain under ",
  " 下，可手动删除。": ". You can delete it manually.",
  对象存储连接正常: "Object storage connected",
  对象存储测试失败: "Object storage test failed",
  "全部步骤已通过，耗时 {0} ms。": "All checks passed in {0} ms.",
  无权限: "Access denied",
  确认并继续: "Confirm and continue",
  "验证有效期最多五分钟。": "Verification lasts up to five minutes.",
  "验证中…": "Verifying…",
  "使用 OpenRUM 密码验证": "Verify with OpenRUM password",
  "使用 LDAP 验证": "Verify with LDAP",
  开放注册: "Open registration",
  已开放: "Open",
  仅受邀: "Invite only",
  "开放后，任何人都能在 /register 创建账号，注册完成就能建立自己的组织和项目，不需要管理员审批。 关闭时，新账号只能通过邀请链接或外部登录产生，并且需要管理员通过。":
    "When open, anyone can register at /register and create organizations and projects without approval. When closed, new accounts require an invitation or external sign-in and administrator approval.",
  "由部署环境配置（": "Configured at deployment (",
  "）；控制台只读，修改请更新部署配置并重启服务。":
    "). To change these read-only settings, update the deployment and restart the service.",
  "邮箱注册：必须点开邮件里的链接验证邮箱。":
    "Email registration requires verification through an emailed link.",
  " 邮件服务已配置。": " Email service configured.",
  "尚未配置邮件服务，邮箱注册不可用，请先到":
    "Email registration is unavailable. Configure the email service in ",
  "设置。": " first.",
  "外部登录注册：使用已启用的 Google、GitHub 或 OIDC 登录；没有邮箱的账号会被要求补填，不再单独验证。":
    "External registration uses enabled Google, GitHub or OIDC providers. Users without an email must supply one without further verification.",
  "密码规则：至少 8 个字符，须同时包含大写字母、小写字母和符号。":
    "Use at least 8 characters including uppercase and lowercase letters and a symbol.",
  "只有 Instance Owner 可以修改。": "Only the instance owner can make changes.",
  "开放注册？": "Open registration?",
  "关闭注册？": "Close registration?",
  "开放后任何能访问这个实例的人都可以创建账号并建立组织。请重新验证 Instance Owner 身份。":
    "Anyone with access to this instance will be able to create an account and organization. Verify your identity as instance owner.",
  "关闭后不能再新注册，已有账号不受影响。请重新验证 Instance Owner 身份。":
    "New registrations will close. Existing accounts are unaffected. Verify your identity as instance owner.",
  待审批: "Pending approval",
  邮箱未验证: "Email unverified",
  "共 {0} 条": "{0} total",
  "第 {0}–{1} 条，共 {2} 条": "{0}–{1} of {2}",
  "现有历史数据已符合当前保留策略，无需调整。":
    "Historical data already meets the current retention policy. No changes needed.",
  "当前概览已过期或已使用，请重新生成历史影响概览。":
    "Preview expired or already used. Generate another preview.",
  "保留策略已发生变化，请刷新后重新生成概览。":
    "Retention policy changed. Refresh and generate another preview.",
  "LDAP 验证失败，请输入当前账号绑定的目录凭证。":
    "LDAP verification failed. Enter the directory credentials linked to this account.",
  "OpenRUM 密码不正确。": "Incorrect OpenRUM password.",
  "目录服务暂不可用，请稍后重试。": "Directory temporarily unavailable. Try again later.",
  "验证尝试次数过多，请稍后重试。": "Too many verification attempts. Try again later.",
  "存储在对象存储 replays/ 前缀下的脱敏回放分片。":
    "Privacy-filtered replay segments stored under the replays/ prefix in object storage.",
};
