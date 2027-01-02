import { tr } from "@/i18n/releases";
import type { SDKPlatform } from "@/lib/api/projects";

export function supportsDebugArtifacts(platform?: SDKPlatform) {
  return platform !== "harmonyos" && platform !== "flutter";
}

export type DebugArtifactType = "sourcemap" | "proguard" | "dsym";

export type SymbolProfile = {
  kind: "web" | "android" | "ios" | "react-native" | "wechat-miniprogram";
  artifactType: DebugArtifactType;
  navLabel: string;
  artifactLabel: string;
  pageDescription: string;
  tokenTitle: string;
  tokenPurposePrefix: string;
  setupTitle: string;
  setupSubtitle: string;
  step2Title: string;
  step2Description: string;
  step3Description: string;
  quickStartDescription: string;
  docsPath: string;
  needsUrlPrefix: boolean;
  allowFolder: boolean;
  showMatchTester: boolean;
  extensions: readonly string[];
  extensionLabel: string;
  inputAccept: string;
  dropTitle: string;
  dropHint: (maxMiB: number) => string;
  uploadSectionAriaLabel: string;
  selectFileAriaLabel: string;
  selectedFilesText: (count: number) => string;
  ignoredFilesText: (count: number) => string;
  emptyArtifactLabel: string;
  emptyReleaseBadge: string;
  releaseListDescription: string;
  selectReleaseHint: string;
  createdReleaseToast: (label: string) => string;
  deletedReleaseToast: (version: string) => string;
};

export function getSymbolProfile(sdkPlatform?: SDKPlatform): SymbolProfile {
  if (sdkPlatform === "android") {
    return {
      kind: "android",
      artifactType: "proguard",
      navLabel: tr("ProGuard 映射表"),
      artifactLabel: tr("ProGuard 映射表"),
      pageDescription:
        "上传 R8 / ProGuard mapping.txt，将混淆后的 Android 崩溃堆栈还原到源码。文件仅保存在私有存储中。",
      tokenTitle: "ProGuard 上传令牌",
      tokenPurposePrefix: "供 CI 或 CLI 上传 R8 / ProGuard mapping.txt（环境变量 ",
      setupTitle: "第一次使用：三步让 ProGuard 符号还原生效",
      setupSubtitle: "在 Release 构建或 CI 中自动登记版本并上传 mapping.txt。",
      step2Title: "配置 CI 上传命令",
      step2Description: "在 Gradle assembleRelease 生成混淆映射表后运行 CLI 上传。",
      step3Description: "构建结束后，对应的版本和 mapping.txt 文件将自动显示在本页。",
      quickStartDescription:
        "在 Gradle Release 构建之后自动上传 R8 / ProGuard 生成的 mapping.txt。",
      docsPath: "sdk/android/",
      needsUrlPrefix: false,
      allowFolder: false,
      showMatchTester: false,
      extensions: [".txt"],
      extensionLabel: "mapping.txt",
      inputAccept: ".txt,text/plain",
      dropTitle: "拖放或选择 R8 / ProGuard mapping.txt 文件",
      dropHint: (maxMiB) =>
        `通常位于 app/build/outputs/mapping/release/mapping.txt，单个文件上限 ${maxMiB} MiB。`,
      uploadSectionAriaLabel: "上传 ProGuard 映射表",
      selectFileAriaLabel: "选择 ProGuard 映射表文件",
      selectedFilesText: (count) => `已选择 ${count} 个 mapping.txt 文件`,
      ignoredFilesText: (count) => `，忽略 ${count} 个非 .txt 文件`,
      emptyArtifactLabel: "这个版本还没有上传 ProGuard 映射表。",
      emptyReleaseBadge: "无映射表",
      releaseListDescription: "选择一个版本，在右侧查看、上传或删除它的 ProGuard 映射表。",
      selectReleaseHint: "选择左侧的一个版本，查看和管理它的 ProGuard 映射表。",
      createdReleaseToast: (label) => `已登记版本 ${label}，现在可以上传 ProGuard 映射表。`,
      deletedReleaseToast: (version) => `已删除版本 ${version} 及其 ProGuard 映射表`,
    };
  }

  if (sdkPlatform === "ios") {
    return {
      kind: "ios",
      artifactType: "dsym",
      navLabel: tr("dSYM 符号表"),
      artifactLabel: tr("dSYM 符号表"),
      pageDescription:
        "上传 Apple dSYM 符号表，将剥离符号的 iOS 崩溃与卡顿堆栈还原为可读函数名。文件仅保存在私有存储中。",
      tokenTitle: "dSYM 上传令牌",
      tokenPurposePrefix: "供 Xcode Archive 或 CI 上传 dSYM 符号表（环境变量 ",
      setupTitle: "第一次使用：三步让 dSYM 符号还原生效",
      setupSubtitle: "在 Xcode Archive 或 CI 中通过 CLI 自动提取并上传 dSYM 符号表。",
      step2Title: "配置 CI 上传命令",
      step2Description: "在 Xcode Archive 产出 .dSYM 包后运行 CLI 自动提取并上传符号表。",
      step3Description: "构建结束后，对应的版本和 dSYM 符号表将自动显示在本页。",
      quickStartDescription:
        "在 macOS / Xcode Archive 完成后直接指向 .dSYM 包，CLI 会自动提取紧凑的 openrum-dsym-v1 符号表并上传。",
      docsPath: "sdk/ios/",
      needsUrlPrefix: false,
      allowFolder: false,
      showMatchTester: false,
      extensions: [".json"],
      extensionLabel: ".openrum-dsym.json",
      inputAccept: ".json,application/json",
      dropTitle: "拖放或选择 .openrum-dsym.json 符号表文件",
      dropHint: (maxMiB) =>
        `若是 Xcode 产出的 .dSYM 目录，推荐使用下方 openrum dsym upload 命令直接提取并上传；此处可手动上传预提取的 .openrum-dsym.json（上限 ${maxMiB} MiB）。`,
      uploadSectionAriaLabel: "上传 dSYM 符号表",
      selectFileAriaLabel: "选择 dSYM 符号表文件",
      selectedFilesText: (count) => `已选择 ${count} 个 .openrum-dsym.json 文件`,
      ignoredFilesText: (count) => `，忽略 ${count} 个非 .json 文件`,
      emptyArtifactLabel: "这个版本还没有上传 dSYM 符号表。",
      emptyReleaseBadge: "无符号表",
      releaseListDescription: "选择一个版本，在右侧查看、上传或删除它的 dSYM 符号表。",
      selectReleaseHint: "选择左侧的一个版本，查看和管理它的 dSYM 符号表。",
      createdReleaseToast: (label) => `已登记版本 ${label}，现在可以上传 dSYM 符号表。`,
      deletedReleaseToast: (version) => `已删除版本 ${version} 及其 dSYM 符号表`,
    };
  }

  if (sdkPlatform === "wechat-miniprogram") {
    return {
      kind: "wechat-miniprogram",
      artifactType: "sourcemap",
      navLabel: "Source Map",
      artifactLabel: "Source Map",
      pageDescription:
        "上传微信小程序构建或 miniprogram-ci 导出的主包与分包 .map 文件，将压缩堆栈还原到原始源码。文件仅保存在私有存储中。",
      tokenTitle: "Source Map 上传令牌",
      tokenPurposePrefix: "供 CI 或 CLI 上传微信小程序 Source Map（环境变量 ",
      setupTitle: "第一次使用：三步让微信小程序 Source Map 生效",
      setupSubtitle:
        "在小程序构建或 miniprogram-ci 导出 Source Map 后，用 CLI 递归上传主包与分包 .map。",
      step2Title: "配置 CI 上传命令",
      step2Description:
        "解压 miniprogram-ci 导出的 Source Map 目录（含主包与分包 .map），使用 CLI 一键上传。",
      step3Description: "上传完成后，对应的版本与主分包 Source Map 文件将自动显示在本页。",
      quickStartDescription:
        "在微信小程序打包或 miniprogram-ci 导出 Source Map 后，使用 @openrum/cli 递归上传主包与分包 .map 文件。",
      docsPath: "sdk/wechat-miniprogram/",
      needsUrlPrefix: false,
      allowFolder: true,
      showMatchTester: false,
      extensions: [".map"],
      extensionLabel: ".map",
      inputAccept: ".map,application/json",
      dropTitle: "拖放或选择小程序 Source Map 目录 / .map 文件",
      dropHint: (maxMiB) =>
        `支持上传主包（app-service.js.map 或 __APP__/app-service.js.map）与分包 .map 目录，单个文件上限 ${maxMiB} MiB。`,
      uploadSectionAriaLabel: "上传 Source Map",
      selectFileAriaLabel: "选择 Source Map 文件",
      selectedFilesText: (count) => `已选择 ${count} 个 .map 文件`,
      ignoredFilesText: (count) => `，忽略 ${count} 个非 .map 文件`,
      emptyArtifactLabel: "这个版本还没有上传 Source Map。",
      emptyReleaseBadge: "无 Source Map",
      releaseListDescription: "选择一个版本，在右侧查看、上传或删除它的 Source Map。",
      selectReleaseHint: "选择左侧的一个版本，查看和管理它的 Source Map。",
      createdReleaseToast: (label) => `已登记版本 ${label}，现在可以上传 Source Map。`,
      deletedReleaseToast: (version) => `已删除版本 ${version} 及其 Source Map`,
    };
  }

  if (sdkPlatform === "react-native") {
    return {
      kind: "react-native",
      artifactType: "sourcemap",
      navLabel: "Source Map",
      artifactLabel: "Source Map",
      pageDescription:
        "上传 React Native（Hermes / Metro）构建产出的 .map 文件，将混淆压缩后的 JS 错误堆栈还原到原始源码。文件仅保存在私有存储中。",
      tokenTitle: "Source Map 上传令牌",
      tokenPurposePrefix: "供 CI 或 CLI 上传 React Native Source Map（环境变量 ",
      setupTitle: "第一次使用：三步让 React Native Source Map 生效",
      setupSubtitle: "在 RN Release 打包产出 bundle .map 后，用 CLI 自动登记版本并上传。",
      step2Title: "配置 CI 上传命令",
      step2Description:
        "在 Android（index.android.bundle.map）或 iOS（main.jsbundle.map）打包后运行 CLI 上传。",
      step3Description: "构建结束后，对应的版本和 Source Map 文件将自动显示在本页。",
      quickStartDescription:
        "在 React Native / Expo 构建生成 Hermes 或 Metro Source Map 后，使用 @openrum/cli 上传 .map 文件。",
      docsPath: "sdk/react-native/",
      needsUrlPrefix: false,
      allowFolder: true,
      showMatchTester: false,
      extensions: [".map"],
      extensionLabel: ".map",
      inputAccept: ".map,application/json",
      dropTitle: "拖放或选择 index.android.bundle.map / main.jsbundle.map",
      dropHint: (maxMiB) =>
        `支持上传 Metro 或 Hermes 合成后的 .map 文件，单个文件上限 ${maxMiB} MiB。`,
      uploadSectionAriaLabel: "上传 Source Map",
      selectFileAriaLabel: "选择 Source Map 文件",
      selectedFilesText: (count) => `已选择 ${count} 个 .map 文件`,
      ignoredFilesText: (count) => `，忽略 ${count} 个非 .map 文件`,
      emptyArtifactLabel: "这个版本还没有上传 Source Map。",
      emptyReleaseBadge: "无 Source Map",
      releaseListDescription: "选择一个版本，在右侧查看、上传或删除它的 Source Map。",
      selectReleaseHint: "选择左侧的一个版本，查看和管理它的 Source Map。",
      createdReleaseToast: (label) => `已登记版本 ${label}，现在可以上传 Source Map。`,
      deletedReleaseToast: (version) => `已删除版本 ${version} 及其 Source Map`,
    };
  }

  return {
    kind: "web",
    artifactType: "sourcemap",
    navLabel: "Source Map",
    artifactLabel: "Source Map",
    pageDescription: tr("上传 Source Map，将错误堆栈还原到源码。文件仅保存在私有存储中。"),
    tokenTitle: "Source Map 上传令牌",
    tokenPurposePrefix: "供 CI 或 Vite 插件上传 Source Map（环境变量 ",
    setupTitle: tr("第一次使用：三步让 Source Map 生效"),
    setupSubtitle: tr("构建时由插件自动登记版本并上传文件；这里不需要手动操作。"),
    step2Title: tr("配置构建插件"),
    step2Description: tr("把插件加进构建配置，并使用隐藏的 Source Map。"),
    step3Description: tr("构建结束后，对应的版本和 Source Map 文件将自动显示在本页。"),
    quickStartDescription: tr(
      "构建结束后自动上传隐藏的 Source Map，并从公开目录删除 .map 与 sourceMappingURL 注释。",
    ),
    docsPath: "sdk/source-maps/",
    needsUrlPrefix: true,
    allowFolder: true,
    showMatchTester: true,
    extensions: [".map"],
    extensionLabel: ".map",
    inputAccept: ".map,application/json",
    dropTitle: tr("拖放或选择构建目录 / .map 文件"),
    dropHint: (maxMiB) =>
      `${tr("拖放 .map 文件或选择文件夹上传；选择文件夹时会保留子目录结构，只上传其中的 .map 文件，单个文件上限 ")}${maxMiB} MiB${tr("。")}`,
    uploadSectionAriaLabel: tr("上传 Source Map"),
    selectFileAriaLabel: tr("选择 Source Map 文件"),
    selectedFilesText: (count) => tr("已选择 {0} 个 .map 文件", count),
    ignoredFilesText: (count) => tr("，忽略 {0} 个非 .map 文件", count),
    emptyArtifactLabel: tr("这个版本还没有 Source Map。"),
    emptyReleaseBadge: tr("无 Source Map"),
    releaseListDescription: tr("选择一个版本，在右侧查看、上传或删除它的 Source Map。"),
    selectReleaseHint: tr("选择左侧的一个版本，查看和管理它的 Source Map。"),
    createdReleaseToast: (label) => tr("已登记版本 {0}，现在可以上传 Source Map。", label),
    deletedReleaseToast: (version) => tr("已删除版本 {0} 及其 Source Map", version),
  };
}
