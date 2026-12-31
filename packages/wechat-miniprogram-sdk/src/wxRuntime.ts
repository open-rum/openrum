import type { DeviceContext } from "@openrum/protocol";
import type {
  HttpRequestInput,
  HttpResponseLike,
  HttpTransportFn,
  QueueStorage,
  WxLike,
  WxPageInstanceLike,
} from "./types.ts";

export interface DetectedWxAccount {
  appId?: string;
  envVersion?: string;
  version?: string;
}

export function resolveWx(explicit?: WxLike): WxLike | undefined {
  if (explicit) return explicit;
  const g = globalThis as { wx?: WxLike };
  return g.wx;
}

export function getActiveWxRoute(): string | undefined {
  try {
    const g = globalThis as { getCurrentPages?: () => WxPageInstanceLike[] };
    if (typeof g.getCurrentPages !== "function") return undefined;
    const pages = g.getCurrentPages();
    if (!Array.isArray(pages) || pages.length === 0) return undefined;
    const top = pages[pages.length - 1];
    return top?.route || top?.__route__ || top?.is || undefined;
  } catch {
    return undefined;
  }
}

export function readWxAccountInfo(wx?: WxLike): DetectedWxAccount {
  if (!wx || typeof wx.getAccountInfoSync !== "function") return {};
  try {
    const info = wx.getAccountInfoSync();
    const mp = info?.miniProgram;
    return {
      appId: typeof mp?.appId === "string" && mp.appId.trim() ? mp.appId.trim() : undefined,
      envVersion:
        typeof mp?.envVersion === "string" && mp.envVersion.trim()
          ? mp.envVersion.trim()
          : undefined,
      version: typeof mp?.version === "string" && mp.version.trim() ? mp.version.trim() : undefined,
    };
  } catch {
    return {};
  }
}

export function mapEnvVersionToEnvironment(envVersion?: string): string {
  switch (envVersion?.trim().toLowerCase()) {
    case "develop":
      return "development";
    case "trial":
      return "staging";
    case "release":
      return "production";
    default:
      return "production";
  }
}

export function normalizeWxNetworkType(raw?: string): DeviceContext["network_type"] {
  switch (raw?.trim().toLowerCase()) {
    case "wifi":
      return "wifi";
    case "2g":
    case "3g":
    case "4g":
    case "5g":
      return "cellular";
    case "none":
      return "none";
    default:
      return "unknown";
  }
}

// Only retain numeric versions and the public entry code. Launch options also
// contain private queries, share tickets and referrer data which must stay local.
export function wxScene(options: unknown): string | undefined {
  const scene = (options as { scene?: unknown } | undefined)?.scene;
  return typeof scene === "number" && Number.isInteger(scene) && scene >= 1000 && scene <= 9999
    ? String(scene)
    : undefined;
}

export function readWxRuntimeTags(wx?: WxLike, captureScene = true): Record<string, string> {
  const tags: Record<string, string> = {};
  const version = /^[0-9]{1,3}(?:[.][0-9]{1,4}){1,3}$/;
  try {
    const info = wx?.getAppBaseInfo?.() ?? wx?.getSystemInfoSync?.();
    if (typeof info?.version === "string" && version.test(info.version))
      tags["wx.version"] = info.version;
    if (typeof info?.SDKVersion === "string" && version.test(info.SDKVersion))
      tags["wx.library"] = info.SDKVersion;
  } catch {
    /* Optional runtime information. */
  }
  if (captureScene) {
    try {
      const scene = wxScene(wx?.getEnterOptionsSync?.() ?? wx?.getLaunchOptionsSync?.());
      if (scene) tags["wx.scene"] = scene;
    } catch {
      /* Older runtimes may not have launch information. */
    }
  }
  return tags;
}

export function readWxDeviceContext(wx?: WxLike): Partial<DeviceContext> {
  if (!wx) return {};
  let brand: string | undefined;
  let model: string | undefined;
  let system: string | undefined;
  let platform: string | undefined;
  let screenWidth: number | undefined;
  let screenHeight: number | undefined;
  let language: string | undefined;

  let readModern = false;
  try {
    if (typeof wx.getDeviceInfo === "function") {
      const d = wx.getDeviceInfo();
      brand = d?.brand;
      model = d?.model;
      system = d?.system;
      platform = d?.platform;
      readModern = true;
    }
    if (typeof wx.getWindowInfo === "function") {
      const w = wx.getWindowInfo();
      screenWidth = w?.screenWidth;
      screenHeight = w?.screenHeight;
      readModern = true;
    }
    if (typeof wx.getAppBaseInfo === "function") {
      const a = wx.getAppBaseInfo();
      language = a?.language;
      readModern = true;
    }
  } catch {
    // Fall back to getSystemInfoSync below.
  }

  if (!readModern && typeof wx.getSystemInfoSync === "function") {
    try {
      const s = wx.getSystemInfoSync();
      brand = s?.brand;
      model = s?.model;
      system = s?.system;
      platform = s?.platform;
      screenWidth = s?.screenWidth;
      screenHeight = s?.screenHeight;
      language = s?.language;
    } catch {
      return {};
    }
  }

  const { osName, osVersion } = parseWxOS(platform, system);
  const lowerModel = (model ?? "").toLowerCase();
  const lowerPlatform = (platform ?? "").toLowerCase();
  const deviceType: DeviceContext["device_type"] =
    lowerPlatform === "mac" || lowerPlatform === "windows"
      ? "desktop"
      : lowerModel.includes("ipad") || lowerModel.includes("pad") || lowerModel.includes("tablet")
        ? "tablet"
        : lowerPlatform === "ios" || lowerPlatform === "android" || lowerPlatform === "ohos"
          ? "mobile"
          : undefined;

  const out: Partial<DeviceContext> = {};
  if (brand && brand.trim()) out.manufacturer = brand.trim().slice(0, 64);
  if (model && model.trim()) out.model = model.trim().slice(0, 64);
  if (osName) out.os_name = osName.slice(0, 32);
  if (osVersion) out.os_version = osVersion.slice(0, 32);
  if (deviceType) out.device_type = deviceType;
  if (typeof screenWidth === "number" && Number.isFinite(screenWidth) && screenWidth >= 0) {
    out.screen_width = Math.min(16384, Math.trunc(screenWidth));
  }
  if (typeof screenHeight === "number" && Number.isFinite(screenHeight) && screenHeight >= 0) {
    out.screen_height = Math.min(16384, Math.trunc(screenHeight));
  }
  if (language && language.trim()) {
    out.locale = language.trim().replace("_", "-").slice(0, 32);
  }
  return out;
}

function parseWxOS(platform?: string, system?: string): { osName?: string; osVersion?: string } {
  const trimmedSystem = system?.trim() ?? "";
  let parsedName: string | undefined;
  let parsedVersion: string | undefined;
  if (trimmedSystem) {
    const space = trimmedSystem.indexOf(" ");
    if (space > 0) {
      parsedName = trimmedSystem.slice(0, space).trim();
      parsedVersion = trimmedSystem.slice(space + 1).trim();
    } else {
      parsedName = trimmedSystem;
    }
  }
  const p = platform?.trim().toLowerCase();
  const osName =
    p === "ios"
      ? "iOS"
      : p === "android"
        ? "Android"
        : p === "ohos"
          ? "HarmonyOS"
          : p === "mac"
            ? "macOS"
            : p === "windows"
              ? "Windows"
              : normalizeSystemName(parsedName);
  return { osName, osVersion: parsedVersion || undefined };
}

function normalizeSystemName(name?: string): string | undefined {
  if (!name) return undefined;
  const lower = name.toLowerCase();
  if (lower === "ios") return "iOS";
  if (lower === "android") return "Android";
  if (lower === "harmonyos" || lower === "ohos") return "HarmonyOS";
  if (lower === "macos") return "macOS";
  if (lower === "windows") return "Windows";
  return name;
}

export function createWxStorage(wx?: WxLike): QueueStorage | undefined {
  if (!wx || typeof wx.getStorageSync !== "function" || typeof wx.setStorageSync !== "function") {
    return undefined;
  }
  const getSync = (key: string): string | null => {
    try {
      const value = wx.getStorageSync!(key);
      if (value === null || value === undefined || value === "") return null;
      return typeof value === "string" ? value : JSON.stringify(value);
    } catch {
      return null;
    }
  };
  const setSync = (key: string, value: string): void => {
    // Let quota or privacy storage failures propagate so Transport can record
    // storage failure diagnostics and fall back to keeping events in memory.
    wx.setStorageSync!(key, value);
  };
  const removeSync = (key: string): void => {
    try {
      if (typeof wx.removeStorageSync === "function") {
        wx.removeStorageSync(key);
      } else {
        wx.setStorageSync!(key, "");
      }
    } catch {
      // Ignore storage failures.
    }
  };
  return {
    getItem: getSync,
    setItem: setSync,
    removeItem: removeSync,
    getItemSync: getSync,
    setItemSync: setSync,
    removeItemSync: removeSync,
  };
}

export function createWxHttpRequest(wx?: WxLike): HttpTransportFn {
  // Capture the raw wx.request reference before network instrumentation proxies it.
  const rawRequest = wx?.request ? wx.request.bind(wx) : undefined;
  return (input: HttpRequestInput): Promise<HttpResponseLike> => {
    if (!rawRequest) {
      return Promise.reject(new Error("wx.request is not available"));
    }
    return new Promise<HttpResponseLike>((resolve, reject) => {
      try {
        rawRequest({
          url: input.url,
          method: input.method,
          header: input.headers,
          data: input.body,
          dataType: "text",
          success: (res) => {
            resolve({
              status: typeof res?.statusCode === "number" ? res.statusCode : 0,
              headers: normalizeHeaderMap(res?.header),
              data: res?.data,
            });
          },
          fail: (err) => {
            reject(new Error(err?.errMsg || "wx.request failed"));
          },
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  };
}

export function normalizeHeaderMap(
  headers?: Record<string, string | undefined>,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers || typeof headers !== "object") return result;
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") {
      result[key.toLowerCase()] = value;
    }
  }
  return result;
}

export function getHeaderValue(
  headers: Record<string, string | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target && typeof value === "string") {
      return value;
    }
  }
  return undefined;
}
