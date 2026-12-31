import type { AppContext, Attributes, DeviceContext, EventContext } from "@openrum/protocol";
import { uuidV4 } from "./ids.ts";
import { buildAppPageUrl, normalizeRoutePath, scrubAttributes, scrubText } from "./privacy.ts";
import type { BreadcrumbInput, QueueStorage, ReactNativeRuntime } from "./types.ts";

const MAX_BREADCRUMBS = 50;

export interface BreadcrumbItem {
  timestamp: string;
  category: string;
  message: string;
  level?: "debug" | "info" | "warning" | "error";
  data?: Attributes;
}

export class ContextManager {
  readonly #environment: string;
  readonly #release?: string;
  readonly #dist?: string;
  readonly #packageName: string;
  readonly #runtime: ReactNativeRuntime;
  readonly #anonKey: string;
  readonly #storage?: QueueStorage;
  #sessionId: string;
  #pageId: string;
  #anonymousUserId: string;
  #userId?: string;
  #route: string;
  #title?: string;
  #tags: Attributes = {};
  #deviceOverrides: Partial<DeviceContext>;
  #appOverrides: Partial<AppContext>;
  #inForeground: boolean;
  #breadcrumbs: BreadcrumbItem[] = [];

  constructor(options: {
    scope: string;
    environment: string;
    release?: string;
    dist?: string;
    packageName?: string;
    initialRoute?: string;
    initialTitle?: string;
    device?: Partial<DeviceContext>;
    app?: Partial<AppContext>;
    runtime: ReactNativeRuntime;
    storage?: QueueStorage;
  }) {
    this.#environment = options.environment;
    this.#release = options.release?.trim().slice(0, 128) || undefined;
    this.#dist = options.dist?.trim().slice(0, 64) || undefined;
    this.#packageName =
      options.packageName?.trim() || options.app?.package_name?.trim() || "react-native.app";
    this.#runtime = options.runtime;
    this.#anonKey = options.scope + ".anonymous";
    this.#storage = options.storage;
    this.#sessionId = uuidV4();
    this.#pageId = uuidV4();
    this.#anonymousUserId = uuidV4();
    this.#route = normalizeRoutePath(options.initialRoute ?? "/");
    this.#title = options.initialTitle ? scrubText(options.initialTitle, 512) : undefined;
    this.#deviceOverrides = { ...options.device };
    this.#appOverrides = { ...options.app };
    this.#inForeground = options.runtime.currentAppState !== "background";
  }

  async hydrateAnonymousId(): Promise<void> {
    if (!this.#storage) return;
    try {
      const existing = await this.#storage.getItem(this.#anonKey);
      if (existing && existing.trim().length > 0 && existing.trim().length <= 128) {
        this.#anonymousUserId = existing.trim();
        return;
      }
      await this.#storage.setItem(this.#anonKey, this.#anonymousUserId);
    } catch {
      // Fall back to in-memory anonymous ID if storage is unavailable.
    }
  }

  async forgetIdentity() {
    if (this.#storage?.removeItem) await this.#storage.removeItem(this.#anonKey);
    else await this.#storage?.setItem(this.#anonKey, "");
  }

  get sessionId(): string {
    return this.#sessionId;
  }

  get pageId(): string {
    return this.#pageId;
  }

  get route(): string {
    return this.#route;
  }

  get environment(): string {
    return this.#environment;
  }

  get release(): string | undefined {
    return this.#release;
  }

  get dist(): string | undefined {
    return this.#dist;
  }

  get userId(): string | undefined {
    return this.#userId;
  }

  get tags(): Attributes | undefined {
    return scrubAttributes(this.#tags);
  }

  rotateSession(): string {
    this.#breadcrumbs = [];
    this.#sessionId = uuidV4();
    this.#pageId = uuidV4();
    return this.#sessionId;
  }

  setRoute(route: string, title?: string): { route: string; pageId: string; changed: boolean } {
    const nextRoute = normalizeRoutePath(route);
    const nextTitle = title !== undefined ? scrubText(title, 512) : undefined;
    const changed =
      nextRoute !== this.#route || (nextTitle !== undefined && nextTitle !== this.#title);
    this.#route = nextRoute;
    if (nextTitle !== undefined) {
      this.#title = nextTitle;
    }
    if (changed) {
      this.#pageId = uuidV4();
    }
    return { route: this.#route, pageId: this.#pageId, changed };
  }

  setUser(userId: string | null | undefined): void {
    const cleaned = userId?.trim() ? scrubText(userId.trim(), 128) : undefined;
    if (!cleaned || (this.#userId && this.#userId !== cleaned)) {
      this.#breadcrumbs = [];
      this.#tags = {};
    }
    this.#userId = cleaned;
  }

  setTag(key: string, value: string | null | undefined): void {
    const k = key.trim().slice(0, 64);
    if (!k) return;
    if (value === null || value === undefined || value === "") {
      delete this.#tags[k];
      return;
    }
    this.#tags[k] = scrubText(String(value), 512);
  }

  setInForeground(inForeground: boolean): void {
    this.#inForeground = inForeground;
  }

  updateDevice(patch: Partial<DeviceContext>): void {
    this.#deviceOverrides = { ...this.#deviceOverrides, ...patch };
  }

  addBreadcrumb(input: BreadcrumbInput, timestamp = new Date().toISOString()): BreadcrumbItem {
    const item: BreadcrumbItem = {
      timestamp,
      category: scrubText(input.category || "custom", 64),
      message: scrubText(input.message || "", 512),
      ...(input.level ? { level: input.level } : {}),
      ...(input.data ? { data: scrubAttributes(input.data) } : {}),
    };
    this.#breadcrumbs.push(item);
    if (this.#breadcrumbs.length > MAX_BREADCRUMBS) {
      this.#breadcrumbs.splice(0, this.#breadcrumbs.length - MAX_BREADCRUMBS);
    }
    return item;
  }

  snapshotBreadcrumbs(): BreadcrumbItem[] {
    return this.#breadcrumbs.map((entry) => ({
      ...entry,
      ...(entry.data ? { data: { ...entry.data } } : {}),
    }));
  }

  snapshot(options?: {
    includeDeviceContext?: boolean;
    trace?: { trace_id: string; span_id?: string };
  }): EventContext {
    const includeDevice = options?.includeDeviceContext ?? true;
    const tags = scrubAttributes(this.#tags);
    const context: EventContext = {
      environment: this.#environment,
      ...(this.#release ? { release: this.#release } : {}),
      ...(this.#dist ? { dist: this.#dist } : {}),
      session_id: this.#sessionId,
      page_id: this.#pageId,
      anonymous_user_id: this.#anonymousUserId,
      ...(this.#userId ? { user_id: this.#userId } : {}),
      page: {
        url: buildAppPageUrl(this.#packageName, this.#route),
        route: this.#route,
        ...(this.#title ? { title: this.#title } : {}),
      },
      ...(options?.trace ? { trace: options.trace } : {}),
      ...(tags ? { tags } : {}),
    };

    if (includeDevice) {
      const device = this.#buildDeviceContext();
      if (device) context.device = device;
      const app = this.#buildAppContext();
      if (app) context.app = app;
    }

    return context;
  }

  #buildDeviceContext(): DeviceContext | undefined {
    const osRaw = this.#runtime.platformOS?.toLowerCase();
    const detectedOS =
      osRaw === "ios"
        ? "iOS"
        : osRaw === "android"
          ? "Android"
          : osRaw === "macos"
            ? "macOS"
            : osRaw === "windows"
              ? "Windows"
              : undefined;
    const versionRaw = this.#runtime.platformVersion;
    const release =
      osRaw === "android" && typeof versionRaw === "number"
        ? this.#runtime.androidRelease
        : versionRaw;
    const detectedOSVersion = release != null ? String(release).slice(0, 32) : undefined;
    const detectedApiLevel =
      osRaw === "android" && typeof versionRaw === "number" && versionRaw >= 1 && versionRaw <= 100
        ? Math.trunc(versionRaw)
        : undefined;
    const detectedDeviceType: DeviceContext["device_type"] = this.#runtime.isTV
      ? "tv"
      : this.#runtime.isPad
        ? "tablet"
        : osRaw === "ios" || osRaw === "android"
          ? "mobile"
          : undefined;
    const scale =
      this.#runtime.screen?.scale && this.#runtime.screen.scale > 0
        ? this.#runtime.screen.scale
        : 1;
    const screenWidth =
      typeof this.#runtime.screen?.width === "number"
        ? clampInt(Math.round(this.#runtime.screen.width * scale), 0, 16384)
        : undefined;
    const screenHeight =
      typeof this.#runtime.screen?.height === "number"
        ? clampInt(Math.round(this.#runtime.screen.height * scale), 0, 16384)
        : undefined;
    const locale = this.#runtime.locale || detectLocale();

    const merged: DeviceContext = {
      ...(osRaw === "ios" ? { manufacturer: "Apple" } : {}),
      ...(this.#runtime.model ? { model: this.#runtime.model.slice(0, 64) } : {}),
      ...(this.#runtime.manufacturer
        ? { manufacturer: this.#runtime.manufacturer.slice(0, 64) }
        : {}),
      ...(detectedOS ? { os_name: detectedOS } : {}),
      ...(detectedOSVersion ? { os_version: detectedOSVersion } : {}),
      ...(detectedApiLevel !== undefined ? { api_level: detectedApiLevel } : {}),
      ...(detectedDeviceType ? { device_type: detectedDeviceType } : {}),
      ...(screenWidth !== undefined ? { screen_width: screenWidth } : {}),
      ...(screenHeight !== undefined ? { screen_height: screenHeight } : {}),
      ...(locale ? { locale: locale.slice(0, 32) } : {}),
      ...this.#deviceOverrides,
    };

    return Object.keys(merged).length > 0 ? merged : undefined;
  }

  #buildAppContext(): AppContext | undefined {
    const merged: AppContext = {
      package_name: this.#packageName.slice(0, 128),
      ...(this.#release ? { version_name: this.#release.slice(0, 64) } : {}),
      ...(this.#dist ? { version_code: this.#dist.slice(0, 32) } : {}),
      in_foreground: this.#inForeground,
      ...this.#appOverrides,
    };
    return Object.keys(merged).length > 0 ? merged : undefined;
  }
}

function detectLocale(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale?.slice(0, 32);
  } catch {
    return undefined;
  }
}

function clampInt(value: number, min: number, max: number): number | undefined {
  if (!Number.isFinite(value)) return undefined;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
