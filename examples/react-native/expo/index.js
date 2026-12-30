import { registerRootComponent } from "expo";
import React, { useEffect, useState } from "react";
import {
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  captureEvent,
  captureException,
  diagnostics,
  flush,
  init,
  markScreenInteractive,
  trackScreen,
} from "@openrum/react-native";

const dsn = process.env.EXPO_PUBLIC_OPENRUM_DSN;
const healthURL = process.env.EXPO_PUBLIC_HEALTH_URL;
const send = globalThis.fetch.bind(globalThis);
let offline = false;

if (dsn) {
  init({
    dsn,
    environment: process.env.EXPO_PUBLIC_OPENRUM_ENVIRONMENT || "production",
    release: "1.0.0",
    dist: Platform.OS + "-1",
    packageName: "dev.openrum.example",
    storage: AsyncStorage,
    // Short enough to exercise session rotation with the Home button.
    sessionTimeoutMs: 10000,
    fetch: (url, options) => {
      if (offline && options?.method === "POST") {
        return Promise.reject(new TypeError("Demo offline"));
      }
      return send(url, options);
    },
  });
}

function Action({ title, onPress, primary, disabled }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary && styles.primary,
        (pressed || disabled) && styles.dim,
      ]}
    >
      <Text style={[styles.buttonText, primary && styles.primaryText]}>{title}</Text>
    </Pressable>
  );
}

function App() {
  const [screen, setScreen] = useState("Home");
  const [status, setStatus] = useState(diagnostics);
  const [blocked, setBlocked] = useState(offline);
  const [message, setMessage] = useState("切换页面或发送事件，观察队列和控制台。");

  useEffect(() => {
    if (!dsn) return;
    trackScreen(screen);
    setStatus(diagnostics());
    const frame = requestAnimationFrame(() => markScreenInteractive());
    return () => cancelAnimationFrame(frame);
  }, [screen]);

  useEffect(() => {
    if (!dsn) return;
    const refresh = () => setStatus(diagnostics());
    const timer = setInterval(refresh, 1000);
    const subscription = AppState.addEventListener("change", refresh);
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);

  async function deliver(note) {
    await flush();
    setStatus(diagnostics());
    setMessage(note);
  }

  async function probe() {
    if (!healthURL) return;
    try {
      const response = await fetch(healthURL);
      await deliver("健康检查返回 HTTP " + response.status);
    } catch {
      await deliver("请求失败，请检查设备能否访问本地服务。");
    }
  }

  function toggleNetwork() {
    offline = !offline;
    setBlocked(offline);
    if (offline) captureEvent("offline_check");
    void deliver(
      offline
        ? "仅模拟 SDK 上报断网，应用的网络保持正常。"
        : "已恢复上报，队列将在退避结束后重试。",
    );
  }

  function stall() {
    // Deliberately miss JS frames in this demo only.
    const start = performance.now();
    while (performance.now() - start < 850) {
      // Busy wait for one frozen frame.
    }
    captureEvent("demo_js_stall");
    setMessage("JS 线程已暂停 850 ms。等待 10 秒或切换页面查看冻结帧率。");
  }

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      <StatusBar barStyle="dark-content" />
      <Text style={styles.brand}>OpenRUM / React Native</Text>
      <Text style={styles.title}>{screen === "Home" ? "上报验证" : "页面详情"}</Text>
      {!status ? (
        <Text style={styles.note}>
          请在 .env.local 中填入 EXPO_PUBLIC_OPENRUM_DSN，然后重新启动 Metro。
        </Text>
      ) : (
        <>
          <View style={styles.panel}>
            <View style={styles.line}>
              <Text style={styles.route}>{status.route}</Text>
              <Text style={styles.badge}>
                {status.stopped ? "已停止" : blocked ? "模拟断网" : "已初始化"}
              </Text>
            </View>
            <View style={styles.line}>
              {[
                ["已发送", status.sentEvents],
                ["排队中", status.queuedEvents],
                ["已丢弃", status.droppedEvents],
              ].map(([label, value]) => (
                <View key={label} style={styles.count}>
                  <Text style={styles.number}>{value}</Text>
                  <Text style={styles.caption}>{label}</Text>
                </View>
              ))}
            </View>
            <Text style={styles.caption}>
              {Platform.OS} · SDK {status.sdkVersion} · 会话 {status.sessionId.slice(0, 8)}
            </Text>
          </View>
          <Text accessibilityLiveRegion="polite" style={styles.note}>
            {message}
          </Text>
          <Action
            primary
            title={screen === "Home" ? "打开详情页" : "返回首页"}
            onPress={() => setScreen(screen === "Home" ? "Detail" : "Home")}
          />
          <View style={styles.grid}>
            <Action
              title="发送事件"
              onPress={() => {
                captureEvent("demo_click", { attributes: { screen } });
                void deliver("已触发 demo_click，查看事件列表核对。");
              }}
            />
            <Action
              title="捕获异常"
              onPress={() => {
                captureException(new Error("OpenRUM demo exception"));
                void deliver("已捕获 JS 异常，查看错误列表核对。");
              }}
            />
            <Action title="请求本地 API" disabled={!healthURL} onPress={probe} />
            <Action title="模拟 JS 卡顿" onPress={stall} />
            <Action title={blocked ? "恢复上报" : "模拟断网"} onPress={toggleNetwork} />
            <Action
              title="立即发送"
              onPress={() => void deliver("已请求发送，限流或断网时仍遵守重试间隔。")}
            />
          </View>
          {process.env.EXPO_PUBLIC_ENABLE_FATAL_TEST === "1" && (
            <Action
              primary
              title="触发 JS 致命异常（应用可能退出）"
              onPress={() =>
                globalThis.ErrorUtils.reportFatalError(new Error("OpenRUM fatal probe"))
              }
            />
          )}
          <Text style={styles.note}>
            按 Home 键切到后台，超过 10 秒再返回，观察会话编号是否变化。
          </Text>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#f2f5fa" },
  content: {
    paddingHorizontal: 22,
    paddingTop: Platform.OS === "ios" ? 24 : 52,
    paddingBottom: 54,
    gap: 12,
  },
  brand: { fontSize: 14, fontWeight: "700", color: "#305bd0" },
  title: { fontSize: 30, fontWeight: "800", color: "#17253b", marginBottom: 6 },
  panel: { backgroundColor: "#142744", borderRadius: 22, padding: 20, gap: 18 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  route: { fontSize: 18, fontWeight: "600", color: "white" },
  badge: { fontSize: 13, color: "#89eed8", fontWeight: "600" },
  count: { flex: 1, gap: 3 },
  number: { fontSize: 30, fontWeight: "700", color: "white", fontVariant: ["tabular-nums"] },
  caption: { fontSize: 13, color: "#bdcee7" },
  note: { color: "#50627b", fontSize: 14, lineHeight: 22, minHeight: 44 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  button: {
    backgroundColor: "white",
    padding: 16,
    borderRadius: 16,
    alignItems: "center",
    flexBasis: "45%",
    flexGrow: 1,
  },
  primary: { backgroundColor: "#2956cd", flexBasis: "auto", flexGrow: 0 },
  buttonText: { color: "#233e68", fontWeight: "600", fontSize: 16 },
  primaryText: { color: "white" },
  dim: { opacity: 0.55 },
});
registerRootComponent(App);
