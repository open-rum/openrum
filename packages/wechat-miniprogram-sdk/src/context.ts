import type { AppContext, Attributes, DeviceContext, EventContext } from "@openrum/protocol";
import { uuidV4 } from "./ids.ts";
import { buildAppPageUrl, normalizeRoutePath, scrubAttributes, scrubText } from "./privacy.ts";
import type { BreadcrumbInput, QueueStorage } from "./types.ts";

const MAX_BREADCRUMBS = 50;

export interface BreadcrumbItem {
  timestamp: string;
  category: string;
  message: string;
  level?: "debug" | "info" | "warning" | "error";
  data?: Attributes;
}

export class ContextManager {
  private readonly environmentValue: string;
  private readonly releaseValue?: string;
  private readonly distValue?: string;
  private readonly appIdValue: string;
  private readonly anonKey: string;
  private readonly storage?: QueueStorage;
  private sessionIdValue: string;
  private pageIdValue: string;
  private anonymousUserId: string;
  private userIdValue?: string;
  private routeValue: string;
  private titleValue?: string;
  readonly runtimeTags: Record<string, string> = {};
  private tagsMap: Attributes = {};
  private detectedDevice: Partial<DeviceContext>;
  private deviceOverrides: Partial<DeviceContext>;
  private appOverrides: Partial<AppContext>;
  private inForeground = true;
  private breadcrumbs: BreadcrumbItem[] = [];

  constructor(options: {
    scope: string;
    environment: string;
    release?: string;
    dist?: string;
    appId?: string;
    buildType?: string;
    versionName?: string;
    initialRoute?: string;
    initialTitle?: string;
    detectedDevice?: Partial<DeviceContext>;
    device?: Partial<DeviceContext>;
    app?: Partial<AppContext>;
    storage?: QueueStorage;
  }) {
    this.environmentValue = options.environment;
    this.releaseValue = options.release?.trim().slice(0, 128) || undefined;
    this.distValue = options.dist?.trim().slice(0, 64) || undefined;
    this.appIdValue =
      options.appId?.trim() || options.app?.package_name?.trim() || "wechat.miniprogram";
    this.anonKey = options.scope + ".anonymous";
    this.storage = options.storage;
    this.sessionIdValue = uuidV4();
    this.pageIdValue = uuidV4();
    this.anonymousUserId = uuidV4();
    this.routeValue = normalizeRoutePath(options.initialRoute ?? "/");
    this.titleValue = options.initialTitle ? scrubText(options.initialTitle, 512) : undefined;
    this.detectedDevice = { ...options.detectedDevice };
    this.deviceOverrides = { ...options.device };
    this.appOverrides = {
      ...(options.versionName ? { version_name: options.versionName.slice(0, 64) } : {}),
      ...(options.buildType ? { build_type: options.buildType.slice(0, 32) } : {}),
      ...options.app,
    };

    // Hydrate synchronously immediately when wx.getStorageSync is available.
    if (this.storage?.getItemSync) {
      try {
        const existing = this.storage.getItemSync(this.anonKey);
        if (existing && existing.trim().length > 0 && existing.trim().length <= 128) {
          this.anonymousUserId = existing.trim();
        } else {
          this.storage.setItemSync?.(this.anonKey, this.anonymousUserId);
        }
      } catch {
        // Fall back to in-memory anonymous ID.
      }
    }
  }

  async hydrateAnonymousId(): Promise<void> {
    if (!this.storage || this.storage.getItemSync) return;
    try {
      const existing = await this.storage.getItem(this.anonKey);
      if (existing && existing.trim().length > 0 && existing.trim().length <= 128) {
        this.anonymousUserId = existing.trim();
        return;
      }
      await this.storage.setItem(this.anonKey, this.anonymousUserId);
    } catch {
      // Fall back to in-memory anonymous ID.
    }
  }

  async clearStorage(): Promise<void> {
    if (!this.storage) return;
    try {
      if (this.storage.removeItem) await this.storage.removeItem(this.anonKey);
      else await this.storage.setItem(this.anonKey, "");
    } catch {
      // Best effort.
    }
  }

  get sessionId(): string {
    return this.sessionIdValue;
  }

  get pageId(): string {
    return this.pageIdValue;
  }

  get route(): string {
    return this.routeValue;
  }

  get environment(): string {
    return this.environmentValue;
  }

  get release(): string | undefined {
    return this.releaseValue;
  }

  rotateSession(): string {
    this.sessionIdValue = uuidV4();
    this.pageIdValue = uuidV4();
    return this.sessionIdValue;
  }

  setRoute(route: string, title?: string): { route: string; pageId: string; changed: boolean } {
    const nextRoute = normalizeRoutePath(route);
    const nextTitle = title !== undefined ? scrubText(title, 512) : undefined;
    const changed =
      nextRoute !== this.routeValue || (nextTitle !== undefined && nextTitle !== this.titleValue);
    this.routeValue = nextRoute;
    if (nextTitle !== undefined) {
      this.titleValue = nextTitle;
    }
    if (changed) {
      this.pageIdValue = uuidV4();
    }
    return { route: this.routeValue, pageId: this.pageIdValue, changed };
  }

  setUser(userId: string | null | undefined): void {
    const cleaned = userId?.trim();
    this.userIdValue = cleaned ? scrubText(cleaned, 128) : undefined;
  }

  setTag(key: string, value: string | null | undefined): void {
    const k = key.trim().slice(0, 64);
    if (!k) return;
    if (value === null || value === undefined || value === "") {
      delete this.tagsMap[k];
      return;
    }
    this.tagsMap[k] = scrubText(String(value), 512);
  }

  setInForeground(inForeground: boolean): void {
    this.inForeground = inForeground;
  }

  updateDetectedDevice(patch: Partial<DeviceContext>): void {
    this.detectedDevice = { ...this.detectedDevice, ...patch };
  }

  updateDevice(patch: Partial<DeviceContext>): void {
    this.deviceOverrides = { ...this.deviceOverrides, ...patch };
  }

  addBreadcrumb(input: BreadcrumbInput, timestamp = new Date().toISOString()): BreadcrumbItem {
    const item: BreadcrumbItem = {
      timestamp,
      category: scrubText(input.category || "custom", 64),
      message: scrubText(input.message || "", 512),
      ...(input.level ? { level: input.level } : {}),
      ...(input.data ? { data: scrubAttributes(input.data) } : {}),
    };
    this.breadcrumbs.push(item);
    if (this.breadcrumbs.length > MAX_BREADCRUMBS) {
      this.breadcrumbs.splice(0, this.breadcrumbs.length - MAX_BREADCRUMBS);
    }
    return item;
  }

  snapshotBreadcrumbs(): BreadcrumbItem[] {
    return this.breadcrumbs.map((entry) => ({
      ...entry,
      ...(entry.data ? { data: { ...entry.data } } : {}),
    }));
  }

  snapshot(options?: {
    includeDeviceContext?: boolean;
    trace?: { trace_id: string; span_id?: string };
  }): EventContext {
    const includeDevice = options?.includeDeviceContext ?? true;
    const tags = scrubAttributes({ ...this.tagsMap, ...this.runtimeTags });
    const context: EventContext = {
      environment: this.environmentValue,
      ...(this.releaseValue ? { release: this.releaseValue } : {}),
      ...(this.distValue ? { dist: this.distValue } : {}),
      session_id: this.sessionIdValue,
      page_id: this.pageIdValue,
      anonymous_user_id: this.anonymousUserId,
      ...(this.userIdValue ? { user_id: this.userIdValue } : {}),
      page: {
        url: buildAppPageUrl(this.appIdValue, this.routeValue),
        route: this.routeValue,
        ...(this.titleValue ? { title: this.titleValue } : {}),
      },
      ...(options?.trace ? { trace: options.trace } : {}),
      ...(tags ? { tags } : {}),
    };

    if (includeDevice) {
      const device = this.buildDeviceContext();
      if (device) context.device = device;
      const app = this.buildAppContext();
      if (app) context.app = app;
    }

    return context;
  }

  private buildDeviceContext(): DeviceContext | undefined {
    const merged: DeviceContext = {
      ...this.detectedDevice,
      ...this.deviceOverrides,
    };
    return Object.keys(merged).length > 0 ? merged : undefined;
  }

  private buildAppContext(): AppContext | undefined {
    const merged: AppContext = {
      package_name: this.appIdValue.slice(0, 128),
      ...(this.releaseValue ? { version_name: this.releaseValue.slice(0, 64) } : {}),
      ...(this.distValue ? { version_code: this.distValue.slice(0, 32) } : {}),
      in_foreground: this.inForeground,
      ...this.appOverrides,
    };
    return Object.keys(merged).length > 0 ? merged : undefined;
  }
}
