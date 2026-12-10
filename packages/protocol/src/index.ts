// Code generated from schema/envelope-v1.json; DO NOT EDIT BY HAND.

export type SchemaVersion = "1.0";
export type EventType = "page_view" | "error" | "web_vital" | "api" | "custom" | "log" | "resource";
export type ResourceType = "script" | "stylesheet" | "image" | "font" | "other";
export type LogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal";
export type NavigationType = "navigate" | "reload" | "back_forward" | "prerender" | "route_change";
export type Attributes = Record<string, string>;
export type HeaderMap = Record<string, string>;
export type Measurements = Record<string, number>;

export interface EnvelopeV1 {
  schema_version: SchemaVersion;
  sent_at: string;
  sdk: { name: string; version: string };
  context: EventContext;
  events: EventV1[];
}

export interface EventContext {
  environment: string;
  release?: string;
  dist?: string;
  session_id: string;
  page_id: string;
  anonymous_user_id: string;
  user_id?: string;
  page: { url: string; route?: string; title?: string; referrer?: string };
  trace?: { trace_id: string; span_id?: string };
  tags?: Attributes;
}

export interface EventBase {
  event_id: string;
  timestamp: string;
  sample_rate?: number;
}

export interface PageViewEvent extends EventBase {
  type: "page_view";
  navigation_type: NavigationType;
}

export interface ErrorEvent extends EventBase {
  type: "error";
  error: { name: string; message: string; stack?: string; handled: boolean; mechanism?: string };
  /**
   * How many occurrences of this error the event stands for. Absent means one.
   * Sent only to an ingest that lists it in the SDK configuration's `eventFields`.
   */
  repeat_count?: number;
  /**
   * False when the error was kept by the error sample rate from a Session whose
   * page views and API Requests were not sampled. Absent means sampled.
   */
  session_sampled?: boolean;
  fingerprint?: string[];
  breadcrumbs?: Array<{
    timestamp: string;
    category: string;
    message: string;
    level?: "debug" | "info" | "warning" | "error";
    data?: Attributes;
  }>;
}

export interface WebVitalEvent extends EventBase {
  type: "web_vital";
  metric: {
    name: "LCP" | "INP" | "CLS" | "FCP" | "TTFB";
    value: number;
    delta?: number;
    rating: "good" | "needs-improvement" | "poor";
    navigation_type?: NavigationType;
  };
}

export interface APIEvent extends EventBase {
  type: "api";
  request: {
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
    url: string;
    status?: number;
    duration_ms: number;
    transfer_size?: number;
    failure?: "network" | "timeout" | "abort" | "http";
    request_headers?: HeaderMap;
    response_headers?: HeaderMap;
    /** A redacted, size-limited copy, present only for endpoints a project opted in. */
    request_body?: string;
    response_body?: string;
  };
}

export interface CustomEvent extends EventBase {
  type: "custom";
  name: string;
  attributes?: Attributes;
  measurements?: Measurements;
}

export interface LogEvent extends EventBase {
  type: "log";
  level: LogLevel;
  message: string;
  logger?: string;
  attributes?: Attributes;
}

/**
 * One static resource load (script, stylesheet, image, font or other). `fetch`,
 * XHR and beacon requests are API Requests and never resource events. Sent only
 * to an ingest that lists `resource` in the SDK configuration's `eventFields`.
 */
export interface ResourceEvent extends EventBase {
  type: "resource";
  resource: {
    resource_type: ResourceType;
    /** The resource URL without credentials, query or fragment; build hashes may be folded. */
    url: string;
    host: string;
    duration_ms: number;
    transfer_size?: number;
    encoded_body_size?: number;
    /** True when the browser served the body from its cache (transfer size 0, body size above 0). */
    cache_hit: boolean;
    /** The HTTP status, when the browser exposes `responseStatus`. */
    status?: number;
    /** False when the resource failed to load. */
    success: boolean;
  };
}

export type EventV1 =
  PageViewEvent | ErrorEvent | WebVitalEvent | APIEvent | CustomEvent | LogEvent | ResourceEvent;
