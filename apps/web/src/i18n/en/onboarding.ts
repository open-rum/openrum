export default {
  "复制 packages/harmonyos-sdk/src 到 entry/src/main/ets/openrum，声明 ohos.permission.INTERNET 并替换示例包名。":
    "Copy packages/harmonyos-sdk/src to entry/src/main/ets/openrum, declare ohos.permission.INTERNET and replace the sample bundle name.",
  "在 runApp 前初始化，并将观察器添加到 MaterialApp。":
    "Initialize before runApp and add the observer to MaterialApp.",
  最近接收的应用数据: "Last accepted app data",
  设备: "Device",
  应用版本: "App version",
  "SDK 版本": "SDK version",
  "请检查拒收原因，修正配置后重新启动应用。":
    "Check the rejection, update the configuration and restart the app.",
  "在真机或模拟器上运行应用并切换页面，接收状态会自动更新。":
    "Launch the app on a device or simulator and navigate to another screen. The status updates automatically.",
  "3. 记录页面切换": "3. Track screen changes",
  "默认使用内存队列。如需重启后补发离线事件，请安装并导入 AsyncStorage，在初始化时传入 storage: AsyncStorage。":
    "The default queue lives in memory. To retry offline events after a restart, install and import AsyncStorage and pass storage: AsyncStorage to init().",
  导航方式: "Navigation library",
  "将路由监听加入根布局，使用文件路径模板避免上报动态参数。":
    "Track routes in your root layout. File templates keep dynamic parameters out of events.",
  "将页面监听合并到现有的 NavigationContainer，保留原有导航结构。":
    "Add these callbacks to your existing NavigationContainer and keep its navigator.",
  "4. 验证设备上报": "4. Verify device reporting",
  "在开发环境中调用一次 verifyOpenRUM()，测试异常会出现在错误列表中。":
    "Call verifyOpenRUM() once during development and look for the test error in Issues.",
  "5. 配置发布版本": "5. Configure releases",
  "将示例包名、release 和 dist 替换为实际构建信息。iOS 和 Android 分别上传与构建匹配的最终 Source Map。":
    "Replace the example package name, release and dist with your build values. Upload the matching final source map for each iOS and Android build.",
  "纯 JS SDK 采集 JavaScript 和 React 异常，原生崩溃与 ANR 暂不采集。":
    "The JS SDK reports JavaScript and React errors. Native crashes and ANRs are currently unsupported.",

  "最近 SDK 请求": "Last SDK request",
  最近拒收: "Last rejection",
  暂无拒收记录: "No rejections recorded",
  接入文档: "SDK docs",
  验证接入: "Verify installation",
  "暂时无法确认接入状态。": "Unable to verify your installation right now.",
  "请先检查上方的拒收原因，再刷新接入页面。":
    "Check the rejection above, then reload the page with the SDK.",
  "打开已安装 SDK 的页面并操作一次，这里会自动更新。":
    "Open a page with the SDK and interact with it. This status updates automatically.",
  "已检测到 SDK 请求，等待数据可查询。":
    "SDK request detected. Waiting for data to become available.",
  "已检测到 SDK 请求，可前往仪表盘查看数据。":
    "SDK request detected. Open the dashboard to explore the data.",
  刷新状态: "Refresh status",
  进阶配置: "Advanced settings",
  "管理上传令牌，还原错误堆栈。": "Manage upload tokens and resolve stack traces.",
  服务端诊断: "Server diagnostics",
  "测试事件只检查服务端接收能力，不验证客户端 SDK，也不计入仪表盘指标。":
    "Test events check server ingestion only. They do not verify the client SDK or count toward dashboard metrics.",
  "服务端已接收测试事件。": "The server accepted the test event.",
  最近采集状态: "Recent collection status",
  最近成功接收: "Last accepted",
  最近数据可查询: "Last queryable data",
  "历史拒收记录 · 此后已成功接收事件": "Earlier rejections · Events accepted since",
  最近检测到事件拒收: "Recent event rejections",
  部分上报请求被拒收: "Some requests were rejected",
  时间未知: "Time unknown",
  "请检查 SDK 配置与事件内容后刷新状态。": "Check SDK settings and event contents, then refresh.",
  "拒收记录不代表全部事件失败。": "Rejections do not mean all events failed.",
  "暂无拒收记录。以上时间是最近一次成功记录，不代表持续在线。":
    "No rejections. Timestamps show the latest success, not continuous availability.",
  尚未观测到: "Not yet observed",
  应用入口文件: "App entry file",
  "在应用启动前初始化。": "Initialize before starting the app.",
  "在 createRoot 之前初始化。": "Initialize before createRoot.",
  "在 createApp 之前初始化。": "Initialize before createApp.",
  "创建客户端组件，并在根布局中引入。":
    "Create a client component and import it in the root layout.",
  "创建客户端插件，由 Nuxt 自动加载。": "Create a client plugin for Nuxt to load automatically.",
  "在 bootstrapApplication 之前初始化。": "Initialize before bootstrapApplication.",
  "在应用启动前初始化；SvelteKit 使用 src/hooks.client.ts。":
    "Initialize before startup. For SvelteKit use src/hooks.client.ts.",
  "在 Application.onCreate() 中初始化一次。": "Initialize once inside Application.onCreate().",
  "在应用启动入口（App.init 或 AppDelegate）中初始化一次。":
    "Initialize once at app startup (App.init or AppDelegate).",
  "在应用入口（App.tsx 或 index.js）中初始化一次。":
    "Initialize once in your app entry file (App.tsx or index.js).",
  "在 app.js 最顶部（注册 App / Page 之前）初始化一次。":
    "Initialize once at the very top of app.js before registering App() or Page().",
  "1. 安装 SDK 并构建 npm": "1. Install SDK and build npm",
  "安装完成后，在微信开发者工具中执行「工具 -> 构建 npm」。":
    "After installing, run Tools -> Build npm in WeChat DevTools.",
  "SDK 会自动代理 Page 与 wx.request、监听全局错误与冷启动性能，并在切后台时通过 wx.setStorageSync 落盘队列。":
    "The SDK automatically instruments Page and wx.request, listens for global errors and startup vitals, and persists queued events via wx.setStorageSync on background.",
  "3. 配置 request 合法域名": "3. Configure request legal domains",
  "在微信公众平台「开发管理 -> 开发设置 -> 服务器域名」中，将 OpenRUM 上报域名（HTTPS）加入 request 合法域名。真机请求不带 Origin 头，无需配置 Allowed Origins。":
    "Add your HTTPS OpenRUM ingest origin to request legal domains in WeChat MP Admin. Device requests omit Origin headers, so Allowed Origins is not required.",
  "在微信开发者工具或真机中调用一次 verifyOpenRUM()，测试异常会出现在错误列表中。":
    "Call verifyOpenRUM() once in WeChat DevTools or on a device and check Issues for the test error.",
  "5. 上传 Source Map": "5. Upload Source Maps",
  "未显式传入 environment 时，SDK 会按 envVersion 自动映射 develop/trial/release。发布前使用 @openrum/cli 上传主包与分包 .map 目录以还原压缩堆栈。":
    "When environment is omitted, the SDK maps envVersion (develop/trial/release) automatically. Upload main and subpackage .map files with @openrum/cli before release.",
  "添加 Gradle 依赖": "Add Gradle dependencies",
  "1. 添加 Gradle 依赖": "1. Add Gradle dependencies",
  "添加 Swift Package 依赖": "Add Swift Package dependency",
  "1. 添加 Swift Package 依赖": "1. Add Swift Package dependency",
  "SDK 安装方式": "SDK installation",
  包管理器: "Package manager",
  "CDN 脚本": "CDN script",
  "安装 SDK": "Install SDK",
  "1. 安装 SDK": "1. Install SDK",
  "初始化 SDK": "Initialize SDK",
  "2. 初始化 SDK": "2. Initialize SDK",
  "将以下代码添加到 HTML 中，无需安装依赖。":
    "Add this code to your HTML. No dependencies required.",
  "CDN 加载方式": "CDN loading",
  "异步加载（推荐）": "Asynchronous (recommended)",
  同步加载: "Synchronous",
  "不阻塞页面加载；SDK 加载完成前的事件可能无法采集。":
    "Does not block page load. Events before the SDK loads may be missed.",
  "先加载 SDK，再执行后续脚本；页面会等待脚本下载完成。":
    "Loads the SDK before subsequent scripts. The page waits for the download.",
  "{0}成功": "{0} successful",
  接入状态: "Connection status",
  连接第一个真实页面: "Connect your first live page",
  "配置 SDK，并查看最近的数据接收状态。": "Set up the SDK and check recent ingestion.",
  无法读取连接状态: "Cannot load connection status",
  " 请确认 API 与 Redis 正常后重试。": " Check API and Redis and try again.",
  "上传令牌、构建插件和已上传的版本都在 Source Map 页管理，用来把压缩后的错误堆栈还原到源码。":
    "Manage upload tokens, build plugins and releases in Source Maps to resolve minified stacks.",
  "管理 Source Map 与上传令牌": "Manage source maps and upload tokens",
  验证数据链路: "Verify pipeline",
  "真实页面尚未发布时，可发送 synthetic Page View 验证 Kafka 与 Consumer；它不会计入生产 KPI。":
    "Before publishing, send a synthetic page view to test Kafka and the consumer. It is excluded from production KPIs.",
  发送测试事件: "Send test event",
  进入仪表盘: "Open dashboard",
  "正在加载 SDK 配置": "Loading SDK settings",
  "无法加载 SDK 接入指引": "Cannot load SDK setup",
  "请重试以获取当前项目的开发平台和配置。": "Retry to get the project platform and configuration.",
  "正在检查 SDK 接入状态": "Checking SDK status",
  等待第一条监控数据: "Waiting for the first event",
  "在 {0} 应用中接入 SDK，收到数据后将自动展示。":
    "Set up the SDK in your {0} app. Data appears once events arrive.",
  安装与配置: "Installation and setup",
  "正在加载 SDK 配置…": "Loading SDK settings…",
  "升级默认 DSN 后可生成完整的 SDK 配置。": "Upgrade the default DSN for complete SDK settings.",
  "生成默认 DSN 后可获取完整的 SDK 配置。": "Generate a default DSN for complete SDK settings.",
  "升级默认 DSN": "Upgrade default DSN",
  "请联系 Owner 或 Admin 获取默认 DSN，并填入下方 SDK 配置。":
    "Ask an owner or admin for the default DSN and enter it below.",
  "上报 Origin 未被允许": "Origin not allowed",
  "将浏览器地址栏中的 Origin 加入项目 Allowed Origins，保存后刷新已接入页面。不要填写路径或结尾斜杠。":
    "Add the browser origin to Allowed Origins without a path or trailing slash. Save and reload the connected page.",
  上报触发限流: "Ingestion rate limited",
  "等待 Retry-After 指定时间；若持续发生，请降低 SDK 采样率或检查是否重复初始化 SDK。":
    "Wait for Retry-After. If this persists, lower SDK sampling or check for duplicate initialization.",
  事件队列暂不可用: "Event queue unavailable",
  "检查 Kafka 与 Ingest ready 状态，恢复后点击“发送测试事件”。服务端不会把未入队事件标记为成功。":
    "Check Kafka and Ingest readiness, then send a test event. Unqueued events are never reported as successful.",
  环境: "Environment",
  环境配置不一致: "Environment mismatch",
  "确保 SDK environment 与项目环境完全一致，然后重新打开应用。":
    "Match the SDK environment exactly to the project environment and reopen the app.",
  事件格式不受支持: "Unsupported event format",
  "升级到最新 SDK，并检查自定义事件名称和属性是否满足长度限制。":
    "Update the SDK and check custom event name and property length limits.",
};
