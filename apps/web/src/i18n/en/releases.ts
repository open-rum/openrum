export default {
  "ProGuard 映射表": "ProGuard mappings",
  "dSYM 符号表": "dSYM files",
  "Vite（React / Vue / Astro）": "Vite (React / Vue / Astro)",
  可用: "Ready",
  校验中: "Verifying",
  等待中: "Waiting",
  计算校验和: "Calculating checksum",
  上传中: "Uploading",
  服务端校验: "Server verification",
  "已跳过（内容相同）": "Skipped (identical)",
  "URL 路径前缀": "URL path prefix",
  "例如 static/app/，站点根目录留空": "e.g. static/app/ or blank for site root",
  "脚本 URL 中域名之后、构建目录之前的部分。匹配名 = 前缀 + 文件在构建目录中的相对路径，例如 脚本":
    "Path between the script domain and build directory. The match name combines the prefix and relative build path. For example, ",
  对应: " maps to ",
  "拖放或选择构建目录 / .map 文件": "Drop or select a build directory or .map files",
  "拖放 .map 文件或选择文件夹上传；选择文件夹时会保留子目录结构，只上传其中的 .map 文件，单个文件上限 ":
    "Drop .map files or choose a folder. Subdirectories are preserved. Only .map files are uploaded. File size limit: ",
  选择文件夹: "Choose folder",
  选择构建目录: "Choose build directory",
  选择文件: "Choose files",
  "选择 Source Map 文件": "Choose source maps",
  "已选择 {0} 个 .map 文件": "Selected {0} .map files",
  "，忽略 {0} 个非 .map 文件": ", ignored {0:other file|other files}",
  "上传 ": "Upload ",
  "{0} 个文件": "{0:file|files}",
  清空结果: "Clear results",
  上传队列: "Upload queue",
  待上传: "Queued",
  "已上传。近 {0} 天内版本 {1}{2}未能还原的错误会自动重新还原。":
    "Uploaded. Unresolved errors from the last {0:day|days} for release {1}{2} will be processed again.",
  "正在处理 {0} 个文件 · ": "Processing {0:file|files} · ",
  "上传结束 · ": "Upload finished · ",
  "，跳过 ": ", skipped ",
  "，失败": ", failed ",
  "{0} 上传进度": "{0} upload progress",
  替换: "Replace",
  登记版本: "Register release",
  "release 与 dist 必须和 SDK 上报的完全一致；重复登记会直接选中已有版本。":
    "Release and dist must exactly match the SDK. Existing releases are selected automatically.",
  留空表示默认: "Leave blank for default",
  "登记中…": "Registering…",
  登记: "Register",
  匹配测试: "Test mapping",
  "用 {0}{1} 的 Source Map 还原一个生产位置，支持直接粘贴堆栈帧自动拆分。":
    "Resolve a production location with maps for {0}{1}. Paste a stack frame to parse it automatically.",
  "先选择一个版本，再输入或粘贴生产报错堆栈位置。":
    "Select a release and enter or paste a production stack location.",
  "脚本 URL 或堆栈帧": "Script URL or stack frame",
  "https://example.com/assets/app.js 或粘贴 at fn (url:行:列)":
    "https://example.com/assets/app.js or at fn (url:line:column)",
  行: "Line",
  测试匹配: "Test match",
  没有匹配位置: "No matching location",
  "期望的匹配名是脚本 URL 路径加 .map，例如":
    "Expected match name: script URL path plus .map, e.g. ",
  "测试失败：": "Test failed: ",
  "CI 自动上传": "Automatic CI upload",
  "构建结束后自动上传隐藏的 Source Map，并从公开目录删除 .map 与 sourceMappingURL 注释。":
    "Upload hidden source maps after building and remove .map files and sourceMappingURL comments from the public directory.",
  "CLI（Next.js / Webpack / 其他）": "CLI (Next.js / Webpack / others)",
  "在 CI 中把上传令牌设为": "In CI, store the upload token in ",
  "；仅在设置该环境变量时启用上传，不影响本地开发与构建。":
    ". Upload runs only when this variable is set, leaving local development and builds unaffected.",
  "release 与 dist 必须与 SDK 的": "Release and dist must match the SDK’s ",
  "一致。": " settings.",
  "已删除版本 {0} 及其 Source Map": "Deleted release {0} and its source maps",
  "实例尚未配置对象存储，暂时无法上传。": "Configure object storage before uploading.",
  "对象存储暂不可用，恢复后再上传。": "Storage unavailable. Upload when restored.",
  "默认 dist": "Default dist",
  "部署于 ": "Deployed ",
  "登记于 ": "Registered ",
  "Source Map 列表加载失败：": "Could not load source maps: ",
  "已上传的 Source Map": "Uploaded source maps",
  匹配名: "Match name",
  大小: "Size",
  "长按删除 {0}": "Hold to delete {0}",
  "这个版本还没有 Source Map。": "No source maps for this release.",
  删除版本: "Delete release",
  "删除版本记录和全部 Source Map 文件；已上报的原始堆栈会保留。":
    "Delete the release and all source maps. Raw stack traces are preserved.",
  "当前存储没有删除权限，存储桶中的文件会保留。":
    "Storage lacks delete permission. Files remain in the bucket.",
  检查对象存储设置: "Check object storage settings",
  "如需开启删除，请联系实例管理员。": "Ask an instance admin to enable deletion.",
  "长按删除版本 {0}": "Hold to delete release {0}",
  长按删除版本: "Hold to delete release",
  "上传和堆栈还原不受影响。删除文件或版本只移除记录，存储桶里的文件会保留，需要自行清理，或配置生命周期规则。":
    "Uploads and resolution still work. Deleting files or releases removes records only. Clean up bucket files manually or configure lifecycle rules.",
  "无 Source Map": "No source maps",
  "{0} 个可用，共 {1} 个文件": "{0} ready of {1:file|files}",
  " 可用": " ready",
  "选择一个版本，在右侧查看、上传或删除它的 Source Map。":
    "Select a release to view, upload or delete its source maps on the right.",
  搜索版本: "Search releases",
  按版本号搜索: "Search by version",
  "没有包含“{0}”的版本。": "No releases contain “{0}”.",
  "还没有登记任何版本。先登记与 SDK 一致的 release，再上传构建产生的隐藏 Source Map。":
    "No releases registered. Register the SDK release and upload hidden source maps from the build.",
  版本列表: "Releases",
  "先创建项目再管理 Source Map。": "Create a project to manage source maps.",
  "已登记版本 {0}，现在可以上传 Source Map。": "Release {0} registered. Upload source maps now.",
  "版本 {0} 已存在，已为你选中。": "Existing release {0} selected.",
  "上传 Source Map，将错误堆栈还原到源码。文件仅保存在私有存储中。":
    "Upload source maps to resolve error stacks to source code. Files stay in private storage.",
  版本加载失败: "Could not load releases",
  "确认当前角色具有项目访问权限后重新加载。": "Check project access and reload.",
  "版本 {0}{1}尚未登记。确认信息后登记，再上传它的 Source Map。":
    "Release {0}{1} is not registered. Verify and register before uploading maps.",
  "登记失败：{0}": "Registration failed: {0}",
  "选择左侧的一个版本，查看和管理它的 Source Map。":
    "Select a release on the left to manage source maps.",
  正在加载版本: "Loading releases",
  "第一次使用：三步让 Source Map 生效": "Set up source maps in three steps",
  "构建时由插件自动登记版本并上传文件；这里不需要手动操作。":
    "The build plugin registers releases and uploads files automatically.",
  创建上传令牌: "Create upload token",
  "令牌只用于上传，保存到 CI 的密钥设置里，环境变量名是":
    "Store this upload-only token as a CI secret named ",
  配置构建插件: "Configure build plugin",
  "把插件加进构建配置，并使用隐藏的 Source Map。":
    "Add the plugin to your build and enable hidden source maps.",
  构建并发布: "Build and deploy",
  等待首次构建上传: "Waiting for first build upload",
  "构建结束后，对应的版本和 Source Map 文件将自动显示在本页。":
    "Releases and source maps appear here after the build.",
  "版本号（": "Version (",
  "）和": ") and ",
  "必须与 SDK 的": " must match the SDK’s ",
  "一致，否则错误堆栈无法还原。": " settings for stacks to resolve.",
  接入与上传令牌: "Setup and upload tokens",
  对象存储暂不可用: "Object storage unavailable",
  "Source Map 只保存在实例的私有对象存储中，配置完成前无法上传。":
    "Source maps require private instance object storage. Configure it to upload files.",
  "已配置的对象存储当前无法连接，上传和还原会暂停，恢复后自动继续。":
    "Storage unreachable. Uploads and resolution resume automatically after recovery.",
  "请联系实例管理员处理。": "Contact your instance admin.",
  前往配置对象存储: "Configure object storage",
  '// vite.config.ts\nimport { defineConfig } from "vite";\nimport { openRUMSourceMaps } from "@openrum/sourcemap/vite";\n\nconst uploadSourceMaps = Boolean(process.env.OPENRUM_UPLOAD_TOKEN);\n\nexport default defineConfig({\n  build: { sourcemap: uploadSourceMaps ? "hidden" : false },\n  plugins: [\n    ...(uploadSourceMaps\n      ? [\n          openRUMSourceMaps({\n            baseUrl: "{0}",\n            projectId: "{1}",\n            release: process.env.OPENRUM_RELEASE!,\n            // token 默认读取 process.env.OPENRUM_UPLOAD_TOKEN\n            // 脚本 URL 的路径前缀，例如 "static/app/"\n            urlPrefix: "",\n          }),\n        ]\n      : []),\n  ],\n});':
    '// vite.config.ts\nimport { defineConfig } from "vite";\nimport { openRUMSourceMaps } from "@openrum/sourcemap/vite";\n\nconst uploadSourceMaps = Boolean(process.env.OPENRUM_UPLOAD_TOKEN);\n\nexport default defineConfig({\n  build: { sourcemap: uploadSourceMaps ? "hidden" : false },\n  plugins: [\n    ...(uploadSourceMaps\n      ? [\n          openRUMSourceMaps({\n            baseUrl: "{0}",\n            projectId: "{1}",\n            release: process.env.OPENRUM_RELEASE!,\n            // token defaults to process.env.OPENRUM_UPLOAD_TOKEN\n            // Script URL path prefix, e.g. "static/app/"\n            urlPrefix: "",\n          }),\n        ]\n      : []),\n  ],\n});',
  '# 在 CI 构建之后、打包镜像或部署之前运行（适用于 Next.js / Webpack 等）\npnpm add -D @openrum/cli\n\nOPENRUM_BASE_URL="{0}" \\\nOPENRUM_PROJECT_ID="{1}" \\\nOPENRUM_RELEASE="$GITHUB_SHA" \\\nOPENRUM_UPLOAD_TOKEN="$OPENRUM_UPLOAD_TOKEN" \\\npnpm exec openrum sourcemaps upload \\\n  --out-dir dist \\\n  --url-prefix ""':
    '# Run after CI build and before packaging or deployment (Next.js, Webpack, etc.)\npnpm add -D @openrum/cli\n\nOPENRUM_BASE_URL="{0}" \\\nOPENRUM_PROJECT_ID="{1}" \\\nOPENRUM_RELEASE="$GITHUB_SHA" \\\nOPENRUM_UPLOAD_TOKEN="$OPENRUM_UPLOAD_TOKEN" \\\npnpm exec openrum sourcemaps upload \\\n  --out-dir dist \\\n  --url-prefix ""',
  "文件超过 {0} MiB 上限，未上传。请拆分产物或关闭该文件的 Source Map。":
    "File exceeds {0} MiB. Split the build or disable source maps for this file.",
  "本次选择中有同名文件，只上传第一个。":
    "Duplicate file name. Only the first file will be uploaded.",
  "上传中断，无法连接 OpenRUM 服务端。请检查网络后重试。":
    "Upload interrupted. Cannot reach OpenRUM. Check your connection and retry.",
  "服务端正忙于处理其他 Source Map 上传，请稍后重试。":
    "Server busy with other uploads. Try later.",
  "文件没有完整传到服务端，请重新上传。": "Incomplete transfer. Upload again.",
  "实例尚未配置对象存储，无法保存 Source Map。请联系实例管理员配置。":
    "Ask an instance admin to configure object storage for source maps.",
  "对象存储暂时不可用。请稍后重试，或请实例管理员检查存储连接。":
    "Object storage unavailable. Retry later or ask an instance admin to check connectivity.",
  "服务端复核失败：存储中的内容与本地计算的 SHA-256 或大小不一致。请重新上传。":
    "Verification failed. Stored SHA-256 or size differs from the local file. Upload again.",
  "该版本已有同名 Source Map，且内容不同。确认是新构建产物后可替换。":
    "This release has a different map with the same name. Verify the new build before replacing it.",
  "文件名或参数无效：{0}": "Invalid file name or parameter: {0}",
  "当前角色没有上传 Source Map 的权限。": "You cannot upload source maps.",
  "版本不存在或已被删除，请刷新页面后重试。": "Release missing or deleted. Refresh and try again.",
  "上传失败，请重试。": "Upload failed. Retry.",
  "服务端校验未通过，请重新上传。": "Server verification failed. Upload again.",
};
