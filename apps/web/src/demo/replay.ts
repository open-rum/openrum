import type { SessionReplay } from "@/lib/api/replays";
import type { SessionTimeline } from "@/lib/api/sessions";
import { demoPlatformKind } from "./storefront";

// rrweb v2 protocol constants (EventType / IncrementalSource / MouseInteractions / NodeType)
const EVENT_FULL_SNAPSHOT = 2;
const EVENT_INCREMENTAL = 3;
const EVENT_META = 4;

const INC_MUTATION = 0;
const INC_MOUSE_MOVE = 1;
const INC_MOUSE_INTERACTION = 2;

const MOUSE_CLICK = 2;

const NODE_DOCUMENT = 0;
const NODE_DOCTYPE = 1;
const NODE_ELEMENT = 2;
const NODE_TEXT = 3;

interface DemoReplayTiming {
  startMs: number;
  errorMs: number;
  endMs: number;
  errorMessage: string;
  route: string;
}

interface SerializedNode {
  id: number;
  type: number;
  name?: string;
  publicId?: string;
  systemId?: string;
  tagName?: string;
  attributes?: Record<string, string>;
  textContent?: string;
  isStyle?: boolean;
  childNodes?: SerializedNode[];
}

export function demoTimelineHasReplay(timeline: SessionTimeline, projectId: string): boolean {
  return demoPlatformKind(projectId) === "web" && timeline.session.errors > 0;
}

function resolveReplayTiming(timeline: SessionTimeline): DemoReplayTiming {
  const sessionStart = Date.parse(timeline.session.startedAt);
  const sessionEnd = Date.parse(timeline.session.endedAt);
  const errorEvent = timeline.events.find((e) => e.kind === "error");
  const errorMs = errorEvent
    ? Date.parse(errorEvent.timestamp)
    : Math.max(sessionStart + 10_000, sessionEnd - 10_000);

  // Error-driven window: up to 45s before the error + 15s post-error tail.
  const startMs = Math.max(sessionStart, errorMs - 45_000);
  const endMs = Math.max(errorMs + 15_000, Math.min(sessionEnd, errorMs + 30_000));
  const safeStartMs = Math.min(startMs, errorMs - 6_000);

  const errorMessage =
    errorEvent?.errorMessage || errorEvent?.title || "Promotion rejected: discountAmount missing";
  const route = errorEvent?.route || timeline.session.exitRoute || "/checkout";

  return {
    startMs: safeStartMs,
    errorMs,
    endMs,
    errorMessage,
    route,
  };
}

function buildSegments(timeline: SessionTimeline): [unknown[], unknown[]] {
  const { startMs, errorMs, endMs, errorMessage, route } = resolveReplayTiming(timeline);
  const preSpan = Math.max(4_000, errorMs - startMs);
  const postSpan = Math.max(6_000, endMs - errorMs);
  const atPre = (ratio: number) => Math.round(startMs + preSpan * ratio);
  const atPost = (ratio: number) => Math.round(errorMs + postSpan * ratio);

  const css = `
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { margin: 0; background: #f8fafc; color: #0f172a; }
    .topbar { display: flex; justify-content: space-between; align-items: center; padding: 16px 32px; background: #ffffff; border-bottom: 1px solid #e2e8f0; }
    .brand { font-weight: 700; font-size: 18px; letter-spacing: -0.02em; }
    .route { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 13px; color: #64748b; background: #f1f5f9; padding: 4px 10px; border-radius: 6px; }
    .container { max-width: 920px; margin: 28px auto; display: grid; grid-template-columns: 1.2fr 0.8fr; gap: 24px; padding: 0 24px; }
    .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; }
    h1 { margin: 0 0 6px; font-size: 20px; }
    .sub { margin: 0 0 20px; font-size: 13px; color: #64748b; }
    .field { margin-bottom: 14px; }
    .label { display: block; font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 6px; }
    .input { width: 100%; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; background: #f8fafc; color: #475569; letter-spacing: 0.08em; }
    .promo-row { display: flex; gap: 8px; }
    .btn { border: 0; border-radius: 8px; padding: 10px 16px; font-size: 14px; font-weight: 600; cursor: pointer; }
    .btn-ghost { background: #f1f5f9; color: #0f172a; }
    .btn-primary { width: 100%; margin-top: 16px; background: #d97706; color: #ffffff; padding: 12px 16px; }
    .summary-item { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #f1f5f9; font-size: 14px; }
    .summary-total { display: flex; justify-content: space-between; padding-top: 14px; font-size: 16px; font-weight: 700; }
    .alert { margin-top: 16px; padding: 12px 14px; border-radius: 8px; font-size: 13px; border: 1px solid #e2e8f0; background: #f8fafc; color: #475569; }
    .alert-error { border-color: #fecaca; background: #fef2f2; color: #b91c1c; font-weight: 500; }
    .privacy-pill { display: inline-block; margin-top: 14px; font-size: 11px; color: #64748b; background: #f1f5f9; padding: 3px 8px; border-radius: 999px; }
  `;

  // Fixed node IDs for incremental mutations:
  // 41 = promo button text, 45 = status/error box, 46 = status/error text, 50 = pay button text
  const doc: SerializedNode = {
    id: 1,
    type: NODE_DOCUMENT,
    childNodes: [
      { id: 2, type: NODE_DOCTYPE, name: "html", publicId: "", systemId: "" },
      {
        id: 3,
        type: NODE_ELEMENT,
        tagName: "html",
        attributes: { lang: "en" },
        childNodes: [
          {
            id: 4,
            type: NODE_ELEMENT,
            tagName: "head",
            attributes: {},
            childNodes: [
              {
                id: 5,
                type: NODE_ELEMENT,
                tagName: "style",
                attributes: {},
                childNodes: [{ id: 6, type: NODE_TEXT, isStyle: true, textContent: css }],
              },
            ],
          },
          {
            id: 10,
            type: NODE_ELEMENT,
            tagName: "body",
            attributes: {},
            childNodes: [
              {
                id: 11,
                type: NODE_ELEMENT,
                tagName: "header",
                attributes: { class: "topbar" },
                childNodes: [
                  {
                    id: 12,
                    type: NODE_ELEMENT,
                    tagName: "div",
                    attributes: { class: "brand" },
                    childNodes: [{ id: 13, type: NODE_TEXT, textContent: "Acme Shop" }],
                  },
                  {
                    id: 14,
                    type: NODE_ELEMENT,
                    tagName: "span",
                    attributes: { class: "route" },
                    childNodes: [{ id: 15, type: NODE_TEXT, textContent: route }],
                  },
                ],
              },
              {
                id: 20,
                type: NODE_ELEMENT,
                tagName: "main",
                attributes: { class: "container" },
                childNodes: [
                  {
                    id: 21,
                    type: NODE_ELEMENT,
                    tagName: "section",
                    attributes: { class: "card" },
                    childNodes: [
                      {
                        id: 22,
                        type: NODE_ELEMENT,
                        tagName: "h1",
                        attributes: {},
                        childNodes: [{ id: 23, type: NODE_TEXT, textContent: "Checkout" }],
                      },
                      {
                        id: 24,
                        type: NODE_ELEMENT,
                        tagName: "p",
                        attributes: { class: "sub" },
                        childNodes: [
                          {
                            id: 25,
                            type: NODE_TEXT,
                            textContent: "Review shipping details and confirm payment.",
                          },
                        ],
                      },
                      {
                        id: 26,
                        type: NODE_ELEMENT,
                        tagName: "div",
                        attributes: { class: "field" },
                        childNodes: [
                          {
                            id: 27,
                            type: NODE_ELEMENT,
                            tagName: "label",
                            attributes: { class: "label" },
                            childNodes: [
                              { id: 28, type: NODE_TEXT, textContent: "Contact email (masked)" },
                            ],
                          },
                          {
                            id: 29,
                            type: NODE_ELEMENT,
                            tagName: "input",
                            attributes: { class: "input", type: "text", value: "***************" },
                            childNodes: [],
                          },
                        ],
                      },
                      {
                        id: 30,
                        type: NODE_ELEMENT,
                        tagName: "div",
                        attributes: { class: "field" },
                        childNodes: [
                          {
                            id: 31,
                            type: NODE_ELEMENT,
                            tagName: "label",
                            attributes: { class: "label" },
                            childNodes: [
                              { id: 32, type: NODE_TEXT, textContent: "Shipping address (masked)" },
                            ],
                          },
                          {
                            id: 33,
                            type: NODE_ELEMENT,
                            tagName: "input",
                            attributes: {
                              class: "input",
                              type: "text",
                              value: "************************",
                            },
                            childNodes: [],
                          },
                        ],
                      },
                      {
                        id: 34,
                        type: NODE_ELEMENT,
                        tagName: "div",
                        attributes: { class: "field" },
                        childNodes: [
                          {
                            id: 35,
                            type: NODE_ELEMENT,
                            tagName: "label",
                            attributes: { class: "label" },
                            childNodes: [
                              { id: 36, type: NODE_TEXT, textContent: "Promo code (masked)" },
                            ],
                          },
                          {
                            id: 37,
                            type: NODE_ELEMENT,
                            tagName: "div",
                            attributes: { class: "promo-row" },
                            childNodes: [
                              {
                                id: 38,
                                type: NODE_ELEMENT,
                                tagName: "input",
                                attributes: { class: "input", type: "text", value: "********" },
                                childNodes: [],
                              },
                              {
                                id: 40,
                                type: NODE_ELEMENT,
                                tagName: "button",
                                attributes: { class: "btn btn-ghost", type: "button" },
                                childNodes: [{ id: 41, type: NODE_TEXT, textContent: "Apply" }],
                              },
                            ],
                          },
                        ],
                      },
                      {
                        id: 45,
                        type: NODE_ELEMENT,
                        tagName: "div",
                        attributes: { class: "alert" },
                        childNodes: [
                          {
                            id: 46,
                            type: NODE_TEXT,
                            textContent: "Ready to submit order.",
                          },
                        ],
                      },
                      {
                        id: 49,
                        type: NODE_ELEMENT,
                        tagName: "button",
                        attributes: { class: "btn btn-primary", type: "button" },
                        childNodes: [
                          { id: 50, type: NODE_TEXT, textContent: "Confirm & Pay $168.00" },
                        ],
                      },
                    ],
                  },
                  {
                    id: 60,
                    type: NODE_ELEMENT,
                    tagName: "aside",
                    attributes: { class: "card" },
                    childNodes: [
                      {
                        id: 61,
                        type: NODE_ELEMENT,
                        tagName: "h1",
                        attributes: {},
                        childNodes: [{ id: 62, type: NODE_TEXT, textContent: "Order Summary" }],
                      },
                      {
                        id: 63,
                        type: NODE_ELEMENT,
                        tagName: "div",
                        attributes: { class: "summary-item" },
                        childNodes: [
                          {
                            id: 64,
                            type: NODE_ELEMENT,
                            tagName: "span",
                            attributes: {},
                            childNodes: [
                              { id: 65, type: NODE_TEXT, textContent: "Runner Pro 2 · Size 42" },
                            ],
                          },
                          {
                            id: 66,
                            type: NODE_ELEMENT,
                            tagName: "span",
                            attributes: {},
                            childNodes: [{ id: 67, type: NODE_TEXT, textContent: "$168.00" }],
                          },
                        ],
                      },
                      {
                        id: 68,
                        type: NODE_ELEMENT,
                        tagName: "div",
                        attributes: { class: "summary-item" },
                        childNodes: [
                          {
                            id: 69,
                            type: NODE_ELEMENT,
                            tagName: "span",
                            attributes: {},
                            childNodes: [
                              { id: 70, type: NODE_TEXT, textContent: "Express Shipping" },
                            ],
                          },
                          {
                            id: 71,
                            type: NODE_ELEMENT,
                            tagName: "span",
                            attributes: {},
                            childNodes: [{ id: 72, type: NODE_TEXT, textContent: "Free" }],
                          },
                        ],
                      },
                      {
                        id: 73,
                        type: NODE_ELEMENT,
                        tagName: "div",
                        attributes: { class: "summary-total" },
                        childNodes: [
                          {
                            id: 74,
                            type: NODE_ELEMENT,
                            tagName: "span",
                            attributes: {},
                            childNodes: [{ id: 75, type: NODE_TEXT, textContent: "Total" }],
                          },
                          {
                            id: 76,
                            type: NODE_ELEMENT,
                            tagName: "span",
                            attributes: {},
                            childNodes: [{ id: 77, type: NODE_TEXT, textContent: "$168.00" }],
                          },
                        ],
                      },
                      {
                        id: 78,
                        type: NODE_ELEMENT,
                        tagName: "span",
                        attributes: { class: "privacy-pill" },
                        childNodes: [
                          {
                            id: 79,
                            type: NODE_TEXT,
                            textContent: "Balanced masking active · Inputs redacted",
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  // Segment 0: Pre-error rolling buffer (FullSnapshot + user moves mouse, applies promo, clicks Pay)
  const seg0: unknown[] = [
    {
      type: EVENT_META,
      timestamp: startMs,
      data: {
        href: `https://shop.openrum.dev${route}`,
        width: 1280,
        height: 720,
      },
    },
    {
      type: EVENT_FULL_SNAPSHOT,
      timestamp: startMs + 50,
      data: {
        node: doc,
        initialOffset: { top: 0, left: 0 },
      },
    },
    {
      type: EVENT_INCREMENTAL,
      timestamp: atPre(0.25),
      data: {
        source: INC_MOUSE_MOVE,
        positions: [
          { x: 420, y: 210, id: 29, timeOffset: 0 },
          { x: 460, y: 295, id: 33, timeOffset: 240 },
          { x: 520, y: 372, id: 40, timeOffset: 520 },
        ],
      },
    },
    {
      type: EVENT_INCREMENTAL,
      timestamp: atPre(0.45),
      data: {
        source: INC_MOUSE_INTERACTION,
        type: MOUSE_CLICK,
        id: 40,
        x: 525,
        y: 374,
      },
    },
    {
      type: EVENT_INCREMENTAL,
      timestamp: atPre(0.48),
      data: {
        source: INC_MUTATION,
        texts: [{ id: 41, value: "Applied" }],
        attributes: [],
        removes: [],
        adds: [],
      },
    },
    {
      type: EVENT_INCREMENTAL,
      timestamp: atPre(0.75),
      data: {
        source: INC_MOUSE_MOVE,
        positions: [
          { x: 480, y: 415, id: 45, timeOffset: 0 },
          { x: 410, y: 485, id: 49, timeOffset: 300 },
        ],
      },
    },
    {
      type: EVENT_INCREMENTAL,
      timestamp: atPre(0.88),
      data: {
        source: INC_MOUSE_INTERACTION,
        type: MOUSE_CLICK,
        id: 49,
        x: 412,
        y: 488,
      },
    },
    {
      type: EVENT_INCREMENTAL,
      timestamp: atPre(0.9),
      data: {
        source: INC_MUTATION,
        texts: [
          { id: 50, value: "Processing payment..." },
          { id: 46, value: "Submitting order to /api/v2/orders/confirm..." },
        ],
        attributes: [],
        removes: [],
        adds: [],
      },
    },
  ];

  // Segment 1: Error moment + post-error tail capture
  const seg1: unknown[] = [
    {
      type: EVENT_INCREMENTAL,
      timestamp: errorMs,
      data: {
        source: INC_MUTATION,
        texts: [
          { id: 46, value: `Error: ${errorMessage}` },
          { id: 50, value: "Retry Payment ($168.00)" },
        ],
        attributes: [{ id: 45, attributes: { class: "alert alert-error" } }],
        removes: [],
        adds: [],
      },
    },
    {
      type: EVENT_INCREMENTAL,
      timestamp: atPost(0.35),
      data: {
        source: INC_MOUSE_MOVE,
        positions: [
          { x: 380, y: 432, id: 45, timeOffset: 0 },
          { x: 425, y: 435, id: 45, timeOffset: 350 },
        ],
      },
    },
    {
      type: EVENT_INCREMENTAL,
      timestamp: atPost(0.72),
      data: {
        source: INC_MOUSE_MOVE,
        positions: [
          { x: 415, y: 486, id: 49, timeOffset: 0 },
          { x: 430, y: 490, id: 49, timeOffset: 280 },
        ],
      },
    },
    {
      type: EVENT_INCREMENTAL,
      timestamp: endMs,
      data: {
        source: INC_MOUSE_INTERACTION,
        type: MOUSE_CLICK,
        id: 49,
        x: 428,
        y: 490,
      },
    },
  ];

  return [seg0, seg1];
}

export function demoReplaySummary(timeline: SessionTimeline) {
  const { startMs, endMs } = resolveReplayTiming(timeline);
  return {
    startedAt: new Date(startMs).toISOString(),
    endedAt: new Date(endMs).toISOString(),
    segmentCount: 2,
    eventCount: 12,
    totalBytes: 4_820,
    triggerKind: "error",
    privacyMode: "balanced",
  };
}

export function demoSessionReplay(
  projectId: string,
  timeline: SessionTimeline,
): SessionReplay | undefined {
  if (!demoTimelineHasReplay(timeline, projectId)) return undefined;
  const { startMs, errorMs, endMs, route } = resolveReplayTiming(timeline);
  const [seg0, seg1] = buildSegments(timeline);
  const seg0Bytes = JSON.stringify(seg0).length;
  const seg1Bytes = JSON.stringify(seg1).length;
  return {
    projectId,
    sessionId: timeline.sessionId,
    environment: timeline.session.environment,
    release: timeline.session.release,
    browser: timeline.session.browser,
    os: timeline.session.os,
    deviceType: timeline.session.deviceType,
    initialRoute: route,
    userId: timeline.session.userId,
    triggerKind: "error",
    privacyMode: "balanced",
    startedAt: new Date(startMs).toISOString(),
    endedAt: new Date(endMs).toISOString(),
    segmentCount: 2,
    eventCount: seg0.length + seg1.length,
    totalBytes: seg0Bytes + seg1Bytes,
    expiresAt: new Date(endMs + 14 * 86_400_000).toISOString(),
    storageState: "ready",
    segments: [
      {
        seq: 0,
        startedAt: new Date(startMs).toISOString(),
        endedAt: new Date(Math.max(startMs + 1000, errorMs - 100)).toISOString(),
        eventCount: seg0.length,
        compressedBytes: Math.round(seg0Bytes * 0.45),
        rawBytes: seg0Bytes,
        hasFullSnapshot: true,
      },
      {
        seq: 1,
        startedAt: new Date(errorMs).toISOString(),
        endedAt: new Date(endMs).toISOString(),
        eventCount: seg1.length,
        compressedBytes: Math.round(seg1Bytes * 0.55),
        rawBytes: seg1Bytes,
        hasFullSnapshot: false,
      },
    ],
  };
}

export function demoSessionReplaySegment(
  projectId: string,
  timeline: SessionTimeline,
  seq: number,
): unknown[] | undefined {
  if (!demoTimelineHasReplay(timeline, projectId)) return undefined;
  const segments = buildSegments(timeline);
  return segments[seq];
}
