import type { RemoteReplayConfig } from "../config.ts";

export type ReplayPrivacyMode = "balanced" | "strict";
export type ReplayTriggerKind = "error" | "manual";
export type ReplayLifecycleState = "dormant" | "buffering" | "capturing" | "stopped";

export interface ReplayEvent {
  type: number;
  timestamp: number;
  data: unknown;
}

export interface ReplayIntegrationOptions {
  /**
   * Local privacy fallback when remote config has not arrived yet or when
   * overriding locally. Defaults to "balanced" (mask all inputs, keep text).
   */
  privacyMode?: ReplayPrivacyMode;
  /** Additional CSS selectors whose text should be masked. */
  maskSelectors?: string[];
  /** CSS selectors whose text may stay visible (passwords are always masked). */
  unmaskSelectors?: string[];
  /** CSS selectors whose entire subtree is replaced with a placeholder block. */
  blockSelectors?: string[];
  /** Replace media elements (img/video/audio/canvas/iframe) with placeholders. */
  blockMedia?: boolean;
  /** Local fallback for pre-error rolling buffer seconds (15–120). Defaults to 60. */
  preErrorBufferSeconds?: number;
  /** Local fallback for post-error tail capture seconds (0–120). Defaults to 30. */
  postErrorCaptureSeconds?: number;
  /** Local fallback for max session capture seconds (60–1800). Defaults to 300. */
  maxSessionDurationSeconds?: number;
  /**
   * Allow buffering before /api/v1/sdk/config arrives. Defaults to false so
   * projects without object storage or with replay disabled incur zero overhead.
   */
  startImmediately?: boolean;
  /** Internal runtime override for deterministic tests. */
  runtime?: ReplayRuntime;
}

export interface FlushReplayOptions {
  /** Optional business reason recorded alongside a manual trigger. */
  reason?: string;
}

export interface ReplaySegmentPayload {
  sessionId: string;
  seq: number;
  startedAt: number;
  endedAt: number;
  environment: string;
  release?: string;
  browser?: string;
  os?: string;
  deviceType?: string;
  initialRoute?: string;
  userId?: string;
  triggerKind: ReplayTriggerKind;
  privacyMode: ReplayPrivacyMode;
  hasFullSnapshot: boolean;
  events: ReplayEvent[];
}

export interface ReplayRecorderHandle {
  stop(): void;
}

export interface ReplayRecorderOptions {
  emit: (event: ReplayEvent, isCheckout?: boolean) => void;
  checkoutEveryNms: number;
  maskAllInputs: boolean;
  maskInputOptions: Record<string, boolean>;
  maskTextClass: string | RegExp;
  maskTextSelector?: string;
  maskTextFn?: (text: string, element: HTMLElement | null) => string;
  blockClass: string | RegExp;
  blockSelector?: string;
  recordCanvas: boolean;
}

export interface ReplayRuntime {
  fetch: typeof globalThis.fetch;
  now: () => number;
  setTimeout: typeof globalThis.setTimeout;
  clearTimeout: typeof globalThis.clearTimeout;
  addEventListener?: (type: string, listener: EventListener) => void;
  removeEventListener?: (type: string, listener: EventListener) => void;
  isHidden?: () => boolean;
  locationHref?: () => string | undefined;
  CompressionStream?: typeof globalThis.CompressionStream;
  Response?: typeof globalThis.Response;
  startRecord: (options: ReplayRecorderOptions) => ReplayRecorderHandle | undefined;
}

export type EffectiveReplayConfig = Required<
  Pick<
    RemoteReplayConfig,
    | "enabled"
    | "available"
    | "errorSampleRate"
    | "privacyMode"
    | "maskSelectors"
    | "unmaskSelectors"
    | "blockSelectors"
    | "blockMedia"
    | "preErrorBufferSeconds"
    | "postErrorCaptureSeconds"
    | "maxSessionDurationSeconds"
  >
>;
