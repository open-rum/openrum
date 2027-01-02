import { reactNativeBuild } from "@/lib/reactNativeBuild";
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
  if (platform === "harmonyos") {
    return `import { createRum } from '../openrum/Harmony';

export const rum = createRum({
  dsn: ${JSON.stringify(dsn ?? "<YOUR_DSN>")},
  environment: ${JSON.stringify(environment)},
  packageName: 'com.example.shop'
});`;
  }
  if (platform === "flutter") {
    const literal = (value: string) => JSON.stringify(value).replaceAll("$", "\\$");
    return `import 'package:flutter/material.dart';
import 'package:openrum/openrum.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final rum = OpenRum(
    dsn: ${literal(dsn ?? "<YOUR_DSN>")},
    environment: ${literal(environment)},
    packageName: 'com.example.shop',
  );
  rum.installErrorHandlers();
  runApp(MaterialApp(
    navigatorObservers: [rum.navigatorObserver],
    home: const MyHomePage(),
  ));
}`;
  }
  if (platform === "wechat-miniprogram") {
    return `import { init } from "@openrum/wechat-miniprogram";

init({
  dsn: "${dsn ?? "<YOUR_DSN>"}",
  environment: "${environment}",
  release: "1.0.0",
});

App({});`;
  }
  if (platform === "react-native") {
    return `import { Platform } from "react-native";
import { init } from "@openrum/react-native";

init({
  dsn: "${dsn ?? "<YOUR_DSN>"}",
  environment: "${environment}",
  release: "${reactNativeBuild.release}",
  dist: Platform.OS === "ios" ? "${reactNativeBuild.ios}" : "${reactNativeBuild.android}",
  packageName: "com.example.app",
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

export const rnNavigation = {
  navigation: `import { useNavigationContainerRef, NavigationContainer } from "@react-navigation/native";
import { createReactNavigationIntegration } from "@openrum/react-native/navigation";

const navigation = createReactNavigationIntegration();

export function RootNavigator() {
  const ref = useNavigationContainerRef();
  const track = () => {
    const route = ref.getCurrentRoute();
    if (route) navigation.onRouteChange(route.name);
  };
  return (
    <NavigationContainer ref={ref} onReady={track} onStateChange={track}>
      {/* Your navigator */}
    </NavigationContainer>
  );
}`,
  expo: `import { useEffect } from "react";
import { Stack, useSegments } from "expo-router";
import { trackScreen } from "@openrum/react-native";

export default function RootLayout() {
  const route = "/" + useSegments().join("/");
  useEffect(() => { trackScreen(route); }, [route]);
  return <Stack />;
}`,
};

export const rnVerification = `import { captureException, diagnostics, flush } from "@openrum/react-native";

export async function verifyOpenRUM() {
  if (!__DEV__) return;
  captureException(new Error("OpenRUM · React Native test"));
  await flush();
  console.log(diagnostics());
}`;

export const wechatMiniProgramVerification = `import { captureException, diagnostics, flush } from "@openrum/wechat-miniprogram";

export async function verifyOpenRUM() {
  captureException(new Error("OpenRUM · WeChat Mini Program test"));
  await flush();
  console.log(diagnostics());
}`;
