import { OPENRUM_BROWSER_SDK_PATH } from "@openrum/protocol/dsn";
import type { SDKPlatform } from "@/lib/api/projects";

export function iosSpmSnippet(): string {
  return `// Package.swift
dependencies: [
    .package(url: "https://github.com/open-rum/openrum-ios.git", from: "0.1.0")
]

// 或在 Xcode 中：File → Add Package Dependencies…
// 输入 https://github.com/open-rum/openrum-ios.git 并勾选 OpenRUM`;
}

export function androidGradleSnippet(): string {
  return `dependencies {
    implementation("dev.openrum:openrum-android:0.1.0")
    // 可选：OkHttp API 监控与 W3C traceparent 透传
    implementation("dev.openrum:openrum-okhttp:0.1.0")
}`;
}

/** SDK initialisation for a package-manager install, placed as the platform expects. */
export function integrationSnippet(platform: SDKPlatform, dsn: string | null, environment: string) {
  if (platform === "react-native") {
    return `import { AppState, Dimensions, Platform } from "react-native";
import { fromReactNative, init } from "@openrum/react-native";

init({
  dsn: "${dsn ?? "<YOUR_DSN>"}",
  environment: "${environment}",
  release: "1.0.0",
  packageName: "com.example.app",
  runtime: fromReactNative({ Platform, Dimensions, AppState }),
});`;
  }
  if (platform === "ios") {
    return `import SwiftUI
import OpenRUM

@main
struct MyApp: App {
    init() {
        OpenRUM.start { options in
            options.dsn = "${dsn ?? "<YOUR_DSN>"}"
            options.environment = "${environment}"
        }
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}`;
  }
  if (platform === "android") {
    return `import android.app.Application
import dev.openrum.android.OpenRUM

class MyApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        OpenRUM.init(this) {
            dsn = "${dsn ?? "<YOUR_DSN>"}"
            environment = "${environment}"
        }
    }
}`;
  }
  const configuration = `init({
  dsn: "${dsn ?? "<YOUR_DSN>"}",
  environment: "${environment}",
});`;
  if (platform === "nextjs") {
    return `"use client";

import { useEffect } from "react";
import { init } from "@openrum/browser";

export function OpenRUM() {
  useEffect(() => {
    ${configuration.replaceAll("\n", "\n    ")}
  }, []);

  return null;
}`;
  }
  if (platform === "nuxt") {
    return `import { init } from "@openrum/browser";

export default defineNuxtPlugin(() => {
  ${configuration.replaceAll("\n", "\n  ")}
});`;
  }
  return `import { init } from "@openrum/browser";

${configuration}`;
}

/** A <script> tag that loads the SDK from this instance, synchronously or asynchronously. */
export type CDNLoadMode = "sync" | "async";

export function cdnSnippet(dsn: string | null, environment: string, loadMode: CDNLoadMode) {
  let source = `<YOUR_OPENRUM_INSTANCE>${OPENRUM_BROWSER_SDK_PATH}`;
  if (dsn) {
    try {
      source = new URL(OPENRUM_BROWSER_SDK_PATH, new URL(dsn).origin).toString();
    } catch {
      // A malformed legacy value should keep the snippet usable as a template.
    }
  }
  if (loadMode === "async") {
    return `<script>
  (function () {
    var script = document.createElement("script");
    script.src = "${source}";
    script.async = true;
    script.onload = function () {
      OpenRUM.init({
        dsn: "${dsn ?? "<YOUR_DSN>"}",
        environment: "${environment}"
      });
    };
    document.head.appendChild(script);
  })();
</script>`;
  }

  return `<script src="${source}"></script>
<script>
  OpenRUM.init({
    dsn: "${dsn ?? "<YOUR_DSN>"}",
    environment: "${environment}"
  });
</script>`;
}
