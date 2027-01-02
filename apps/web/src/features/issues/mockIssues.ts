import { harmonyFailures, flutterFailures, demoPlatformKind, clientRow } from "@/demo/storefront";
import { nativeDiagnosis } from "./nativeDiagnosis";
import { tr } from "@/i18n";
import type {
  EventDetail,
  IssueDetailResponse,
  IssueFilters,
  IssueOverviewResponse,
  IssueStatus,
  IssuesResponse,
  SessionTimeline,
} from "@/lib/api/issues";
import type { OrganizationMember } from "@/lib/api/projects";
import { TIME_SERIES_MAX_POINTS } from "@/lib/charts/timeSeries";
import { queryTerms } from "@/lib/search/query";
import { parseTerm } from "@/lib/search/terms";
import { withStatusInQuery } from "./issueQuery";

type MockStackFrameSeed = {
  fn: string;
  bundleUrl: string;
  bundleLine: number;
  bundleCol: number;
  source: string;
  line: number;
  column: number;
  sourceContent?: string;
};

type MockIssueSeed = {
  fingerprint: string;
  errorType: string;
  title: string;
  mechanism: string;
  handled: boolean;
  status: IssueStatus;
  culprit: { function: string; file: string };
  route: string;
  pageUrl: string;
  /** Relative share of total events in the range. */
  events: number;
  users: number;
  sessions: number;
  /** Fraction into the selected range for firstSeenAt (negative = before range). */
  firstSeenOffset: number;
  /** Minutes ago relative to `filters.to`. */
  lastSeenMinutesAgo: number;
  /** Assigned slot index into the organization member list (undefined = unassigned). */
  assigneeSlot?: number;
  release: string;
  primaryBrowser: string;
  primaryOs: string;
  primaryDevice: string;
  primaryCountry: string;
  /** Shape of the sparkline & issue trend (24 weights). */
  curve: number[];
  frames: MockStackFrameSeed[];
  relatedApi: {
    method: string;
    url: string;
    status: number;
    failure?: string;
    durationMs: number;
  };
  breadcrumbs: string[];
};

const PRICING_SOURCE = `export interface CartLine {
  sku: string;
  unitPrice: number;
  quantity: number;
}

export interface PromoResult {
  code: string;
  discountAmount: number;
}

export function applyPromoCode(cart: CartLine[], promo?: PromoResult) {
  const subtotal = cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const capped = Math.min(subtotal, promo.discountAmount);
  return {
    subtotal,
    discount: capped,
    payable: Math.max(0, subtotal - capped),
  };
}`;

const CHECKOUT_HOOK_SOURCE = `export function useCheckoutSummary(cart: CartLine[], couponCode: string) {
  const { data: promo } = useCouponValidation(couponCode);
  return useMemo(() => {
    const pricing = applyPromoCode(cart, promo?.applied);
    return { ...pricing, currency: "CNY" as const };
  }, [cart, promo]);
}`;

const PAYMENT_SOURCE = `export async function confirmPaymentIntent(intentId: string, token: string) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(\`/api/v2/payments/intents/\${intentId}/confirm\`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Idempotency-Key": token },
      signal: controller.signal,
    });
    if (!response.ok) {
      const error = new PaymentDeclinedError("Payment intent confirmation timed out after 15000ms");
      client.captureError(error);
      return { ok: false, error };
    }
    return response.json();
  } finally {
    window.clearTimeout(timer);
  }
}`;

const LAZY_CHUNK_SOURCE = `export async function loadRouteModule<T>(importer: () => Promise<T>, chunkId: number) {
  try {
    return await importer();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("Failed to fetch dynamically imported module")) {
      throw new ChunkLoadError(\`Loading chunk \${chunkId} failed (missing: /assets/ProductGallery-8f2a9c.js)\`);
    }
    throw error;
  }
}`;

const PRICE_TAG_SOURCE = `export function hydrateCurrency(amount: number, locale: string, currency: string) {
  const formatted = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(amount / 100);
  if (typeof window !== "undefined" && !formatted.startsWith("¥")) {
    throw new HydrationError("Text content does not match server-rendered HTML in <PriceTag>");
  }
  return formatted;
}`;

const DELIVERY_SOURCE = tr(
  'export function formatDeliveryWindow(etaIso: string, timeZone: string) {\n  const eta = new Date(etaIso.replace(" ", "T"));\n  const formatter = new Intl.DateTimeFormat(formatLocale, {\n    month: "numeric",\n    day: "numeric",\n    timeZone,\n  });\n  return `预计 ${formatter.format(eta)} 送达`;\n}',
);

const INVENTORY_SOURCE = `export async function reserveCartInventory(cartId: string, items: Array<{ sku: string; qty: number }>) {
  const res = await fetch("/api/v2/inventory/reserve", {
    method: "POST",
    body: JSON.stringify({ cartId, items }),
    headers: { "Content-Type": "application/json" },
  });
  if (!res.ok) {
    throw new NetworkError("Failed to fetch /api/v2/inventory/reserve (ERR_HTTP2_PROTOCOL_ERROR)");
  }
  return res.json();
}`;

const STORAGE_SOURCE = `export function persistCartDraft(key: string, draft: unknown) {
  const serialized = JSON.stringify(draft);
  window.localStorage.setItem(key, serialized);
  return serialized.length;
}`;

const RECEIPT_SOURCE = `export async function parseOrderReceipt(orderId: string) {
  const response = await fetch(\`/api/v2/orders/\${orderId}/receipt\`);
  const payload = await response.text();
  return JSON.parse(payload) as OrderReceipt;
}`;

const SEARCH_SOURCE = `export async function fetchSearchSuggestions(query: string, signal: AbortSignal) {
  const res = await fetch(\`/api/v2/search/suggest?q=\${encodeURIComponent(query)}\`, { signal });
  if (!res.ok) throw new Error(\`Suggestion request failed: \${res.status}\`);
  return res.json();
}`;

const PAY_BRIDGE_SOURCE = `export function mountPayBridge(iframe: HTMLIFrameElement, sessionToken: string) {
  const bridgeWindow = iframe.contentWindow;
  if (!bridgeWindow) return null;
  bridgeWindow.document.title = \`Checkout Bridge · \${sessionToken.slice(0, 6)}\`;
  return bridgeWindow;
}`;

export const ISSUE_SEEDS: MockIssueSeed[] = [
  {
    fingerprint: "a4f91e0c72b8d3014e9a6b2f5c108e7d",
    errorType: "TypeError",
    title: "Cannot read properties of undefined (reading 'discountAmount')",
    mechanism: "onerror",
    handled: false,
    status: "regressed",
    culprit: { function: "applyPromoCode", file: "src/features/checkout/pricing.ts" },
    route: "/checkout",
    pageUrl: "https://shop.openrum.dev/checkout?step=payment",
    events: 1482,
    users: 642,
    sessions: 718,
    firstSeenOffset: -2.4,
    lastSeenMinutesAgo: 3,
    assigneeSlot: 0,
    release: "web@2.14.3",
    primaryBrowser: "Chrome",
    primaryOs: "macOS",
    primaryDevice: "desktop",
    primaryCountry: "CN",
    curve: [
      18, 14, 12, 10, 9, 12, 16, 22, 28, 34, 38, 42, 46, 52, 68, 96, 134, 168, 192, 174, 148, 126,
      98, 84,
    ],
    frames: [
      {
        fn: "applyPromoCode",
        bundleUrl: "https://cdn.openrum.dev/assets/checkout-9e4a1f.js",
        bundleLine: 1,
        bundleCol: 42188,
        source: "src/features/checkout/pricing.ts",
        line: 14,
        column: 39,
        sourceContent: PRICING_SOURCE,
      },
      {
        fn: "useCheckoutSummary",
        bundleUrl: "https://cdn.openrum.dev/assets/checkout-9e4a1f.js",
        bundleLine: 1,
        bundleCol: 41602,
        source: "src/features/checkout/useCheckoutSummary.ts",
        line: 4,
        column: 21,
        sourceContent: CHECKOUT_HOOK_SOURCE,
      },
      {
        fn: "renderWithHooks",
        bundleUrl: "https://cdn.openrum.dev/assets/vendor-react-18d2c0.js",
        bundleLine: 2,
        bundleCol: 11840,
        source: "node_modules/react-dom/cjs/react-dom.production.min.js",
        line: 164,
        column: 18,
      },
      {
        fn: "performUnitOfWork",
        bundleUrl: "https://cdn.openrum.dev/assets/vendor-react-18d2c0.js",
        bundleLine: 2,
        bundleCol: 34210,
        source: "node_modules/react-dom/cjs/react-dom.production.min.js",
        line: 248,
        column: 9,
      },
    ],
    relatedApi: {
      method: "POST",
      url: "/api/v2/coupons/validate",
      status: 200,
      durationMs: 142,
    },
    breadcrumbs: [
      "navigation:/cart -> /checkout",
      tr("click:button#apply-coupon (使用优惠码 SPRING26)"),
      "fetch:POST /api/v2/coupons/validate 200 (142ms)",
      "error:TypeError: Cannot read properties of undefined (reading 'discountAmount')",
    ],
  },
  {
    fingerprint: "c82b4d90e1a37f5289c40d6e12a7b3f1",
    errorType: "PaymentDeclinedError",
    title: "Payment intent confirmation timed out after 15000ms",
    mechanism: "custom",
    handled: true,
    status: "unresolved",
    culprit: { function: "confirmPaymentIntent", file: "src/features/checkout/paymentClient.ts" },
    route: "/checkout",
    pageUrl: "https://shop.openrum.dev/checkout?step=confirm",
    events: 926,
    users: 412,
    sessions: 468,
    firstSeenOffset: 0.38,
    lastSeenMinutesAgo: 5,
    assigneeSlot: 1,
    release: "web@2.14.3",
    primaryBrowser: "Safari",
    primaryOs: "iOS",
    primaryDevice: "mobile",
    primaryCountry: "CN",
    curve: [
      0, 0, 0, 0, 0, 0, 0, 0, 12, 28, 54, 72, 86, 104, 118, 92, 78, 64, 58, 52, 46, 38, 32, 28,
    ],
    frames: [
      {
        fn: "confirmPaymentIntent",
        bundleUrl: "https://cdn.openrum.dev/assets/checkout-9e4a1f.js",
        bundleLine: 1,
        bundleCol: 58920,
        source: "src/features/checkout/paymentClient.ts",
        line: 11,
        column: 21,
        sourceContent: PAYMENT_SOURCE,
      },
      {
        fn: "mutationFn",
        bundleUrl: "https://cdn.openrum.dev/assets/vendor-query-5f1a9c.js",
        bundleLine: 1,
        bundleCol: 9412,
        source: "node_modules/@tanstack/query-core/build/modern/mutation.js",
        line: 198,
        column: 24,
      },
    ],
    relatedApi: {
      method: "POST",
      url: "/api/v2/payments/intents/pi_3Qm82a/confirm",
      status: 504,
      failure: "timeout",
      durationMs: 15012,
    },
    breadcrumbs: [
      "navigation:/checkout?step=shipping -> /checkout?step=confirm",
      tr("click:button[data-testid='pay-now'] (立即支付 ¥428.00)"),
      "fetch:POST /api/v2/payments/intents/pi_3Qm82a/confirm 504 (15012ms)",
      "error:PaymentDeclinedError: Payment intent confirmation timed out after 15000ms",
    ],
  },
  {
    fingerprint: "e19f70c4b2d83a6157e04a9b8d2c6f43",
    errorType: "ChunkLoadError",
    title: "Loading chunk 482 failed (missing: /assets/ProductGallery-8f2a9c.js)",
    mechanism: "onunhandledrejection",
    handled: false,
    status: "unresolved",
    culprit: { function: "loadRouteModule", file: "src/router/lazyChunk.ts" },
    route: "/products/:slug",
    pageUrl: "https://shop.openrum.dev/products/runner-pro-2",
    events: 614,
    users: 389,
    sessions: 412,
    firstSeenOffset: -1.6,
    lastSeenMinutesAgo: 8,
    release: "web@2.14.2",
    primaryBrowser: "Chrome",
    primaryOs: "Windows",
    primaryDevice: "desktop",
    primaryCountry: "US",
    curve: [
      20, 18, 16, 15, 19, 24, 32, 41, 38, 35, 31, 29, 26, 28, 34, 31, 27, 24, 22, 20, 19, 17, 15,
      13,
    ],
    frames: [
      {
        fn: "loadRouteModule",
        bundleUrl: "https://cdn.openrum.dev/assets/router-3b71e2.js",
        bundleLine: 1,
        bundleCol: 14210,
        source: "src/router/lazyChunk.ts",
        line: 7,
        column: 13,
        sourceContent: LAZY_CHUNK_SOURCE,
      },
      {
        fn: "loadRoute",
        bundleUrl: "https://cdn.openrum.dev/assets/vendor-router-a21c04.js",
        bundleLine: 1,
        bundleCol: 28104,
        source: "node_modules/@tanstack/router-core/dist/esm/router.js",
        line: 412,
        column: 19,
      },
    ],
    relatedApi: {
      method: "GET",
      url: "/api/v2/products/runner-pro-2",
      status: 200,
      durationMs: 84,
    },
    breadcrumbs: [
      "navigation:/category/running -> /products/runner-pro-2",
      "click:a.product-card-link",
      "error:ChunkLoadError: Loading chunk 482 failed",
    ],
  },
  {
    fingerprint: "7d3e9a15c4b8602f19a5d3e84b7c2019",
    errorType: "HydrationError",
    title: "Text content does not match server-rendered HTML in <PriceTag>",
    mechanism: "console.error",
    handled: true,
    status: "unresolved",
    culprit: { function: "hydrateCurrency", file: "src/components/PriceTag.tsx" },
    route: "/products/:slug",
    pageUrl: "https://shop.openrum.dev/products/summit-shell-jacket",
    events: 438,
    users: 284,
    sessions: 302,
    firstSeenOffset: -4.2,
    lastSeenMinutesAgo: 12,
    assigneeSlot: 0,
    release: "web@2.14.3",
    primaryBrowser: "Edge",
    primaryOs: "Windows",
    primaryDevice: "desktop",
    primaryCountry: "SG",
    curve: [
      14, 12, 11, 13, 15, 18, 22, 24, 21, 19, 20, 23, 25, 22, 20, 19, 18, 17, 16, 18, 19, 17, 15,
      14,
    ],
    frames: [
      {
        fn: "hydrateCurrency",
        bundleUrl: "https://cdn.openrum.dev/assets/product-4c11a8.js",
        bundleLine: 1,
        bundleCol: 8824,
        source: "src/components/PriceTag.tsx",
        line: 8,
        column: 11,
        sourceContent: PRICE_TAG_SOURCE,
      },
      {
        fn: "hydrateRoot",
        bundleUrl: "https://cdn.openrum.dev/assets/vendor-react-18d2c0.js",
        bundleLine: 2,
        bundleCol: 61022,
        source: "node_modules/react-dom/cjs/react-dom.production.min.js",
        line: 392,
        column: 14,
      },
    ],
    relatedApi: {
      method: "GET",
      url: "/api/v2/pricing/rates?currency=SGD",
      status: 200,
      durationMs: 63,
    },
    breadcrumbs: [
      "navigation:/ -> /products/summit-shell-jacket",
      "fetch:GET /api/v2/pricing/rates?currency=SGD 200 (63ms)",
      "error:HydrationError: Text content does not match server-rendered HTML in <PriceTag>",
    ],
  },
  {
    fingerprint: "5b1c8e27a9f043d6e281b4a9c37f5062",
    errorType: "RangeError",
    title: "Invalid time value when formatting delivery estimate",
    mechanism: "onerror",
    handled: false,
    status: "unresolved",
    culprit: { function: "formatDeliveryWindow", file: "src/lib/date/delivery.ts" },
    route: "/cart",
    pageUrl: "https://shop.openrum.dev/cart",
    events: 312,
    users: 214,
    sessions: 229,
    firstSeenOffset: -3.1,
    lastSeenMinutesAgo: 19,
    release: "web@2.14.2",
    primaryBrowser: "Safari",
    primaryOs: "iOS",
    primaryDevice: "mobile",
    primaryCountry: "JP",
    curve: [
      10, 9, 8, 7, 9, 12, 14, 17, 19, 16, 15, 14, 13, 15, 16, 14, 13, 12, 11, 13, 12, 11, 10, 9,
    ],
    frames: [
      {
        fn: "formatDeliveryWindow",
        bundleUrl: "https://cdn.openrum.dev/assets/cart-7a03d9.js",
        bundleLine: 1,
        bundleCol: 19014,
        source: "src/lib/date/delivery.ts",
        line: 8,
        column: 25,
        sourceContent: DELIVERY_SOURCE,
      },
      {
        fn: "renderWithHooks",
        bundleUrl: "https://cdn.openrum.dev/assets/vendor-react-18d2c0.js",
        bundleLine: 2,
        bundleCol: 11840,
        source: "node_modules/react-dom/cjs/react-dom.production.min.js",
        line: 164,
        column: 18,
      },
    ],
    relatedApi: {
      method: "GET",
      url: "/api/v2/shipping/estimate?region=JP",
      status: 200,
      durationMs: 118,
    },
    breadcrumbs: [
      "navigation:/products/trail-x-gtx -> /cart",
      "fetch:GET /api/v2/shipping/estimate?region=JP 200 (118ms)",
      "error:RangeError: Invalid time value when formatting delivery estimate",
    ],
  },
  {
    fingerprint: "2f8a6c41d3e950b718c4a2e6d9f31084",
    errorType: "NetworkError",
    title: "Failed to fetch /api/v2/inventory/reserve (ERR_HTTP2_PROTOCOL_ERROR)",
    mechanism: "onunhandledrejection",
    handled: false,
    status: "unresolved",
    culprit: { function: "reserveCartInventory", file: "src/services/inventory.ts" },
    route: "/checkout",
    pageUrl: "https://shop.openrum.dev/checkout",
    events: 246,
    users: 168,
    sessions: 184,
    firstSeenOffset: -1.1,
    lastSeenMinutesAgo: 26,
    release: "web@2.14.3",
    primaryBrowser: "Chrome",
    primaryOs: "Android",
    primaryDevice: "mobile",
    primaryCountry: "CN",
    curve: [6, 5, 6, 8, 9, 11, 14, 16, 15, 13, 12, 11, 10, 12, 14, 13, 11, 9, 8, 9, 8, 7, 6, 6],
    frames: [
      {
        fn: "reserveCartInventory",
        bundleUrl: "https://cdn.openrum.dev/assets/checkout-9e4a1f.js",
        bundleLine: 1,
        bundleCol: 27410,
        source: "src/services/inventory.ts",
        line: 8,
        column: 11,
        sourceContent: INVENTORY_SOURCE,
      },
    ],
    relatedApi: {
      method: "POST",
      url: "/api/v2/inventory/reserve",
      status: 0,
      failure: "network",
      durationMs: 842,
    },
    breadcrumbs: [
      "click:button.checkout-submit",
      "fetch:POST /api/v2/inventory/reserve 0 (network)",
      "error:NetworkError: Failed to fetch /api/v2/inventory/reserve",
    ],
  },
  {
    fingerprint: "9c4d1b72e8a53f6024d9e1b7a6c38520",
    errorType: "QuotaExceededError",
    title: "Failed to execute 'setItem' on 'Storage': draft cart exceeded quota",
    mechanism: "custom",
    handled: true,
    status: "ignored",
    culprit: { function: "persistCartDraft", file: "src/store/cartPersistence.ts" },
    route: "/cart",
    pageUrl: "https://shop.openrum.dev/cart",
    events: 184,
    users: 122,
    sessions: 136,
    firstSeenOffset: -6.5,
    lastSeenMinutesAgo: 41,
    release: "web@2.14.1",
    primaryBrowser: "Safari",
    primaryOs: "macOS",
    primaryDevice: "desktop",
    primaryCountry: "US",
    curve: [8, 7, 8, 7, 8, 9, 8, 7, 8, 8, 9, 8, 7, 8, 8, 7, 8, 7, 8, 7, 6, 7, 7, 6],
    frames: [
      {
        fn: "persistCartDraft",
        bundleUrl: "https://cdn.openrum.dev/assets/cart-7a03d9.js",
        bundleLine: 1,
        bundleCol: 6120,
        source: "src/store/cartPersistence.ts",
        line: 3,
        column: 23,
        sourceContent: STORAGE_SOURCE,
      },
    ],
    relatedApi: {
      method: "PUT",
      url: "/api/v2/cart/draft",
      status: 200,
      durationMs: 74,
    },
    breadcrumbs: [
      "click:button.add-to-cart",
      "error:QuotaExceededError: draft cart exceeded quota",
    ],
  },
  {
    fingerprint: "4e7a2c91b5d8306f14a9c2e8d7b51390",
    errorType: "SyntaxError",
    title: "Unexpected token '<', \"<!doctype \"... is not valid JSON",
    mechanism: "onunhandledrejection",
    handled: false,
    status: "resolved",
    culprit: { function: "parseOrderReceipt", file: "src/features/orders/api.ts" },
    route: "/account/orders/:id",
    pageUrl: "https://shop.openrum.dev/account/orders/SO-261203-041",
    events: 142,
    users: 96,
    sessions: 104,
    firstSeenOffset: -2.0,
    lastSeenMinutesAgo: 185,
    assigneeSlot: 1,
    release: "web@2.14.2",
    primaryBrowser: "Firefox",
    primaryOs: "Linux",
    primaryDevice: "desktop",
    primaryCountry: "DE",
    curve: [14, 16, 18, 22, 19, 15, 12, 9, 7, 5, 3, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    frames: [
      {
        fn: "parseOrderReceipt",
        bundleUrl: "https://cdn.openrum.dev/assets/orders-1b9c0e.js",
        bundleLine: 1,
        bundleCol: 10420,
        source: "src/features/orders/api.ts",
        line: 4,
        column: 15,
        sourceContent: RECEIPT_SOURCE,
      },
    ],
    relatedApi: {
      method: "GET",
      url: "/api/v2/orders/SO-261203-041/receipt",
      status: 502,
      durationMs: 312,
    },
    breadcrumbs: [
      "navigation:/account/orders -> /account/orders/SO-261203-041",
      "fetch:GET /api/v2/orders/SO-261203-041/receipt 502 (312ms)",
      "error:SyntaxError: Unexpected token '<'",
    ],
  },
  {
    fingerprint: "1a6b9d34f7c2805e39b1d4a7c8e62041",
    errorType: "AbortError",
    title: "Signal is aborted without reason during search typeahead",
    mechanism: "handled",
    handled: true,
    status: "resolved",
    culprit: { function: "fetchSearchSuggestions", file: "src/features/search/useSuggestions.ts" },
    route: "/search",
    pageUrl: "https://shop.openrum.dev/search?q=jacket",
    events: 98,
    users: 74,
    sessions: 81,
    firstSeenOffset: -5.0,
    lastSeenMinutesAgo: 240,
    release: "web@2.14.1",
    primaryBrowser: "Chrome",
    primaryOs: "macOS",
    primaryDevice: "desktop",
    primaryCountry: "CN",
    curve: [11, 10, 9, 12, 10, 8, 7, 6, 5, 4, 4, 3, 3, 2, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0],
    frames: [
      {
        fn: "fetchSearchSuggestions",
        bundleUrl: "https://cdn.openrum.dev/assets/search-5a2d18.js",
        bundleLine: 1,
        bundleCol: 4820,
        source: "src/features/search/useSuggestions.ts",
        line: 2,
        column: 15,
        sourceContent: SEARCH_SOURCE,
      },
    ],
    relatedApi: {
      method: "GET",
      url: "/api/v2/search/suggest?q=jacket",
      status: 0,
      failure: "aborted",
      durationMs: 42,
    },
    breadcrumbs: [
      "input:input[name='search'] (jacket)",
      "fetch:GET /api/v2/search/suggest?q=jacket aborted",
    ],
  },
  {
    fingerprint: "6f2e8a49c1d735b048e2a9c6d1f47038",
    errorType: "SecurityError",
    title: "Blocked a frame with origin from accessing cross-origin checkout bridge",
    mechanism: "onerror",
    handled: false,
    status: "unresolved",
    culprit: { function: "mountPayBridge", file: "src/features/checkout/payBridge.ts" },
    route: "/checkout",
    pageUrl: "https://shop.openrum.dev/checkout?provider=3ds",
    events: 64,
    users: 49,
    sessions: 52,
    firstSeenOffset: 0.62,
    lastSeenMinutesAgo: 15,
    release: "web@2.14.3",
    primaryBrowser: "Safari",
    primaryOs: "iOS",
    primaryDevice: "mobile",
    primaryCountry: "GB",
    curve: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 6, 8, 9, 8, 7, 6, 6, 5, 5],
    frames: [
      {
        fn: "mountPayBridge",
        bundleUrl: "https://cdn.openrum.dev/assets/checkout-9e4a1f.js",
        bundleLine: 1,
        bundleCol: 63401,
        source: "src/features/checkout/payBridge.ts",
        line: 4,
        column: 16,
        sourceContent: PAY_BRIDGE_SOURCE,
      },
    ],
    relatedApi: {
      method: "POST",
      url: "/api/v2/payments/3ds/session",
      status: 200,
      durationMs: 196,
    },
    breadcrumbs: [
      "navigation:/checkout -> /checkout?provider=3ds",
      "fetch:POST /api/v2/payments/3ds/session 200 (196ms)",
      "error:SecurityError: Blocked a frame with origin",
    ],
  },
];

const INTERVAL_CANDIDATES = [
  5 * 60,
  15 * 60,
  30 * 60,
  60 * 60,
  3 * 60 * 60,
  6 * 60 * 60,
  12 * 60 * 60,
  24 * 60 * 60,
];

function chooseIntervalSeconds(from: Date, to: Date): number {
  const spanSeconds = Math.max(60, Math.round((to.getTime() - from.getTime()) / 1000));
  for (const candidate of INTERVAL_CANDIDATES) {
    if (Math.ceil(spanSeconds / candidate) <= TIME_SERIES_MAX_POINTS) return candidate;
  }
  return INTERVAL_CANDIDATES[INTERVAL_CANDIDATES.length - 1];
}

function buildBuckets(from: Date, to: Date) {
  const intervalSeconds = chooseIntervalSeconds(from, to);
  const stepMs = intervalSeconds * 1000;
  const start = Math.floor(from.getTime() / stepMs) * stepMs;
  const end = to.getTime();
  const buckets: number[] = [];
  for (let at = start; at < end; at += stepMs) {
    buckets.push(at);
  }
  if (!buckets.length) buckets.push(start);
  return { intervalSeconds, buckets };
}

function scaleFactor(from: Date, to: Date): number {
  const hours = Math.max(1, (to.getTime() - from.getTime()) / 3_600_000);
  return Math.max(0.25, Math.min(8, hours / 24));
}

function resampleCurve(curve: number[], count: number, total: number): number[] {
  if (count <= 0) return [];
  const raw = Array.from({ length: count }, (_, idx) => {
    const pos = count === 1 ? 0 : (idx / (count - 1)) * (curve.length - 1);
    const low = Math.floor(pos);
    const high = Math.min(curve.length - 1, low + 1);
    const frac = pos - low;
    return curve[low] * (1 - frac) + curve[high] * frac;
  });
  const sum = raw.reduce((acc, v) => acc + v, 0);
  if (sum <= 0) return raw.map(() => 0);
  const scaled = raw.map((v) => Math.round((v / sum) * total));
  return scaled;
}

function resolveAssignee(
  seed: MockIssueSeed,
  members: OrganizationMember[] | undefined,
): string | null {
  if (seed.assigneeSlot === undefined || !members?.length) return null;
  return members[seed.assigneeSlot % members.length]?.userId ?? null;
}

function buildIssueItem(
  seed: MockIssueSeed,
  filters: IssueFilters & { eventScale?: number },
  members: OrganizationMember[] | undefined,
): IssuesResponse["issues"][number] {
  const scale =
    (filters.eventScale ?? 1) *
    scaleFactor(filters.from, filters.to) *
    (filters.environment === "staging" ? 0.08 : 1);
  const rangeMs = Math.max(60_000, filters.to.getTime() - filters.from.getTime());
  const events = Math.max(1, Math.round(seed.events * scale));
  const users = Math.max(1, Math.round(seed.users * scale));
  const sessions = Math.max(users, Math.round(seed.sessions * scale));
  const firstSeenAt = new Date(filters.from.getTime() + seed.firstSeenOffset * rangeMs);
  const lastSeenAt = new Date(
    Math.max(firstSeenAt.getTime(), filters.to.getTime() - seed.lastSeenMinutesAgo * 60_000),
  );
  const status: IssueStatus = seed.status;
  return {
    fingerprint: seed.fingerprint,
    fingerprintVersion: 2,
    title: seed.title,
    errorType: seed.errorType,
    errorSource: seed.mechanism === "custom" ? "custom" : undefined,
    events,
    users,
    sessions,
    firstSeenAt: firstSeenAt.toISOString(),
    lastSeenAt: lastSeenAt.toISOString(),
    status,
    assigneeUserId: resolveAssignee(seed, members),
    resolvedInReleaseId: status === "resolved" ? "web@2.14.3" : null,
    resolvedAt:
      status === "resolved"
        ? new Date(filters.to.getTime() - 120 * 60_000).toISOString()
        : undefined,
    trend: resampleCurve(seed.curve, 24, events),
    culprit: seed.culprit,
  };
}

function matchesFilters(
  seed: MockIssueSeed,
  item: IssuesResponse["issues"][number],
  filters: IssueFilters,
): boolean {
  if (filters.status) {
    if (filters.status === "unresolved") {
      if (item.status !== "unresolved" && item.status !== "regressed") return false;
    } else if (item.status !== filters.status) {
      return false;
    }
  }
  if (filters.errorType && seed.errorType !== filters.errorType) return false;
  if (filters.fingerprint && seed.fingerprint !== filters.fingerprint) return false;
  if (filters.release && seed.release !== filters.release) return false;
  if (filters.browser && seed.primaryBrowser !== filters.browser) return false;
  if (filters.deviceType && seed.primaryDevice !== filters.deviceType) return false;
  if (filters.country && seed.primaryCountry !== filters.country) return false;
  if (filters.route && seed.route !== filters.route) return false;
  if (
    filters.environment &&
    filters.environment !== "production" &&
    filters.environment !== "staging"
  )
    return false;
  if (filters.newOnly && Date.parse(item.firstSeenAt) < filters.from.getTime()) return false;
  if (filters.assignee === "none" && item.assigneeUserId) return false;
  if (
    filters.assignee &&
    filters.assignee !== "none" &&
    filters.assignee !== "me" &&
    item.assigneeUserId !== filters.assignee
  ) {
    return false;
  }

  const kind = demoPlatformKind(filters.projectId);
  const index = ISSUE_SEEDS.findIndex((item) => item.fingerprint === seed.fingerprint);
  const client = kind === "web" ? undefined : clientRow(kind, index, seed.route);
  const os =
    kind === "react-native" && seed.mechanism?.startsWith("rn.")
      ? seed.primaryOs
      : (client?.os ?? seed.primaryOs);
  const haystack = [
    seed.title,
    seed.errorType,
    seed.culprit.file,
    seed.culprit.function,
    seed.route,
    seed.release,
    seed.primaryBrowser,
    item.status,
  ]
    .join(" ")
    .toLowerCase();

  if (filters.title && !haystack.includes(filters.title.toLowerCase())) return false;

  if (filters.q) {
    for (const raw of queryTerms(filters.q)) {
      const parsed = parseTerm(raw);
      if (!parsed) {
        if (!haystack.includes(raw.toLowerCase())) return false;
        continue;
      }
      const field = parsed.field.toLowerCase();
      const values = parsed.values.map((v) => v.toLowerCase());
      const value = values[0] ?? "";
      let hit = true;
      if (!field || field === "title" || field === "message" || field === "error.message") {
        hit = haystack.includes(value);
      } else if (field === "is" || field === "status") {
        if (value === "unresolved") {
          hit = item.status === "unresolved" || item.status === "regressed";
        } else if (value === "new") {
          hit = Date.parse(item.firstSeenAt) >= filters.from.getTime();
        } else if (value === "unassigned") {
          hit = !item.assigneeUserId;
        } else if (value === "assigned") {
          hit = Boolean(item.assigneeUserId);
        } else {
          hit = item.status === value;
        }
      } else if (field === "error.kind") {
        hit =
          demoPlatformKind(filters.projectId) === "react-native" &&
          values.includes(nativeDiagnosis(seed.mechanism)?.toLowerCase() ?? "js");
      } else if (field === "error.source") {
        hit = seed.mechanism === "custom" && values.includes("custom");
      } else if (field === "error.type" || field === "errortype" || field === "type") {
        hit = values.includes(seed.errorType.toLowerCase());
      } else if (field === "route" || field === "page") {
        hit = values.includes((client?.route ?? seed.route).toLowerCase());
      } else if (field === "os") {
        hit = values.includes(os.toLowerCase());
      } else if (field === "dist" && client) {
        hit = values.includes(kind === "react-native" ? os.toLowerCase() + "-240" : kind + "-380");
      } else if (field.startsWith("attributes.") && client) {
        hit = values.includes(client.attributes[field.slice("attributes.".length)]?.toLowerCase());
      } else if (field === "country") {
        hit = values.includes(seed.primaryCountry.toLowerCase());
      } else if (field === "release") {
        hit = values.includes((client?.release ?? seed.release).toLowerCase());
      } else if (field === "browser") {
        hit = values.includes(seed.primaryBrowser.toLowerCase());
      } else if (field === "device" || field === "devicetype") {
        hit = values.includes((client?.deviceType ?? seed.primaryDevice).toLowerCase());
      } else if (field === "environment") {
        hit = values.includes("production");
      } else if (field === "fingerprint") {
        hit = values.includes(seed.fingerprint.toLowerCase());
      } else if (field === "assigned" || field === "assignee") {
        hit = value === "none" ? !item.assigneeUserId : Boolean(item.assigneeUserId);
      }
      if (parsed.negated ? hit : !hit) return false;
    }
  }
  return true;
}

function buildFacets(
  items: Array<{ seed: MockIssueSeed; item: IssuesResponse["issues"][number] }>,
) {
  const aggregate = (getter: (entry: (typeof items)[number]) => string) => {
    const map = new Map<string, { events: number; users: number }>();
    for (const entry of items) {
      const key = getter(entry);
      const current = map.get(key) ?? { events: 0, users: 0 };
      current.events += entry.item.events;
      current.users += entry.item.users;
      map.set(key, current);
    }
    return Array.from(map.entries())
      .map(([value, counts]) => ({ value, ...counts }))
      .sort((a, b) => b.events - a.events);
  };
  const totalEvents = items.reduce((sum, entry) => sum + entry.item.events, 0);
  const totalUsers = items.reduce((sum, entry) => sum + entry.item.users, 0);
  return {
    environments: [
      { value: "production", events: totalEvents, users: totalUsers },
      {
        value: "staging",
        events: Math.max(12, Math.round(totalEvents * 0.08)),
        users: Math.max(6, Math.round(totalUsers * 0.06)),
      },
    ],
    releases: aggregate((e) => e.seed.release),
    browsers: aggregate((e) => e.seed.primaryBrowser),
    deviceTypes: aggregate((e) => e.seed.primaryDevice),
    countries: aggregate((e) => e.seed.primaryCountry),
  };
}

// Preserve fingerprints so sample and session deep links can reconstruct the same failure.
function projectSeeds(projectId: string) {
  const kind = demoPlatformKind(projectId);
  if (kind === "flutter" || kind === "harmonyos")
    return ISSUE_SEEDS.map((seed, index) => {
      const client = clientRow(kind, index, seed.route);
      const failures = kind === "flutter" ? flutterFailures : harmonyFailures;
      const { fn, file, type, message } = failures[index % failures.length];
      const source = (kind === "flutter" ? "package:shop/" : "entry/src/main/ets/pages/") + file;
      return {
        ...seed,
        title: message,
        errorType: type,
        mechanism:
          kind === "harmonyos"
            ? "arkts.manual"
            : type === "FlutterError"
              ? "flutter.framework"
              : "flutter.platform",
        handled: false,
        primaryOs: client.os,
        primaryDevice: "mobile",
        primaryBrowser: "",
        route: client.route,
        pageUrl: "app://com.acme.shop" + client.route,
        release: client.release,
        culprit: { function: fn, file: source },
        breadcrumbs: [client.route],
        frames: [
          { fn, bundleUrl: source, bundleLine: 42, bundleCol: 8, source, line: 42, column: 8 },
        ],
      };
    });
  if (kind !== "react-native") return ISSUE_SEEDS;
  const failures = [
    [
      "rn.ios.exception",
      "NSInvalidArgumentException",
      "Invalid payment token",
      "PaymentBridge",
      "authorize",
      "swift",
    ],
    [
      "rn.android.anr",
      "ApplicationNotResponding",
      "Main thread blocked while reading the cart",
      "CartRepository",
      "loadCart",
      "kt",
    ],
    [
      "rn.android.oom",
      "OutOfMemoryError",
      "Failed to allocate product image",
      "ImageCache",
      "decode",
      "kt",
    ],
    [
      "rn.android.crash",
      "IllegalStateException",
      "Checkout activity has been destroyed",
      "CheckoutActivity",
      "submit",
      "kt",
    ],
  ] as const;
  return ISSUE_SEEDS.map((seed, index) => {
    const failure = failures[index - 1];
    if (!failure) return seed;
    const [mechanism, errorType, title, module, fn, ext] = failure;
    const file = module + "." + ext;
    const frame = {
      fn: module + "." + fn,
      bundleUrl: file,
      bundleLine: 42,
      bundleCol: 1,
      source: file,
      line: 42,
      column: 1,
    };
    return {
      ...seed,
      mechanism,
      errorType,
      title,
      handled: false,
      release: "rn@2.4.0",
      primaryOs: ext === "kt" ? "Android" : "iOS",
      primaryDevice: "mobile",
      culprit: { function: frame.fn, file },
      frames: [frame],
    };
  });
}

export function mockIssues(filters: IssueFilters, members?: OrganizationMember[]): IssuesResponse {
  const { intervalSeconds } = buildBuckets(filters.from, filters.to);
  const built = projectSeeds(filters.projectId).map((seed) => ({
    seed,
    item: buildIssueItem(seed, filters, members),
  }));
  const matched = built.filter(({ seed, item }) => matchesFilters(seed, item, filters));
  const sorted = [...matched].sort((a, b) => {
    switch (filters.sort) {
      case "users":
        return b.item.users - a.item.users;
      case "last_seen":
        return Date.parse(b.item.lastSeenAt) - Date.parse(a.item.lastSeenAt);
      case "first_seen":
        return Date.parse(b.item.firstSeenAt) - Date.parse(a.item.firstSeenAt);
      case "trend": {
        const recentA = (a.item.trend ?? []).slice(-6).reduce((s, n) => s + n, 0);
        const recentB = (b.item.trend ?? []).slice(-6).reduce((s, n) => s + n, 0);
        return recentB - recentA;
      }
      default:
        return b.item.events - a.item.events;
    }
  });
  return {
    issues: sorted.map(({ item }) => item),
    trendIntervalSeconds: intervalSeconds,
    facets: buildFacets(built),
  };
}

export function mockIssueOverview(
  filters: IssueFilters,
  members?: OrganizationMember[],
): IssueOverviewResponse {
  const { intervalSeconds, buckets } = buildBuckets(filters.from, filters.to);
  const overviewQuery = withStatusInQuery(filters.q, "all");
  const built = projectSeeds(filters.projectId)
    .map((seed) => ({
      seed,
      item: buildIssueItem(seed, filters, members),
    }))
    .filter(({ seed, item }) =>
      matchesFilters(seed, item, {
        ...filters,
        q: overviewQuery || undefined,
        status: undefined,
        assignee: undefined,
        newOnly: undefined,
      }),
    );

  const perBucket = buckets.map(() => ({
    events: 0,
    anonymousUsers: 0,
    identifiedUsers: 0,
    sessions: 0,
    pages: 0,
  }));

  for (const { seed, item } of built) {
    const series = resampleCurve(seed.curve, buckets.length, item.events);
    const userRatio = item.events > 0 ? item.users / item.events : 0.45;
    const sessionRatio = item.events > 0 ? item.sessions / item.events : 0.55;
    series.forEach((count, index) => {
      perBucket[index].events += count;
      const users = Math.round(count * userRatio);
      perBucket[index].anonymousUsers += users;
      perBucket[index].identifiedUsers += Math.round(users * 0.46);
      perBucket[index].sessions += Math.round(count * sessionRatio);
      if (count > 0) perBucket[index].pages += 1;
    });
  }

  const groupBy = (getter: (entry: (typeof built)[number]) => string) => {
    const totals = new Map<string, number>();
    for (const entry of built) {
      const key = getter(entry);
      totals.set(key, (totals.get(key) ?? 0) + entry.item.events);
    }
    return Array.from(totals.entries())
      .map(([value, events]) => ({ value, events }))
      .sort((a, b) => b.events - a.events);
  };

  return {
    from: filters.from.toISOString(),
    to: filters.to.toISOString(),
    intervalSeconds,
    trend: buckets.map((at, index) => ({
      bucket: new Date(at).toISOString(),
      ...perBucket[index],
    })),
    errorTypes: groupBy((e) => e.seed.errorType),
    pages: groupBy((e) => e.seed.route),
    countries: groupBy((e) => e.seed.primaryCountry),
  };
}

function findSeed(fingerprint: string, projectId: string): MockIssueSeed {
  return projectSeeds(projectId).find((item) => item.fingerprint === fingerprint) ?? ISSUE_SEEDS[0];
}

export function mockIssueDetail(
  filters: IssueFilters & { eventScale?: number },
  fingerprint: string,
  members?: OrganizationMember[],
): IssueDetailResponse {
  const seed = findSeed(fingerprint, filters.projectId);
  const issue = buildIssueItem(seed, filters, members);
  const { intervalSeconds, buckets } = buildBuckets(filters.from, filters.to);
  const counts = resampleCurve(seed.curve, buckets.length, issue.events);
  const userRatio = issue.events > 0 ? issue.users / issue.events : 0.48;
  const sessionRatio = issue.events > 0 ? issue.sessions / issue.events : 0.56;

  return {
    from: filters.from.toISOString(),
    to: filters.to.toISOString(),
    intervalSeconds,
    issue,
    trend: buckets.map((at, index) => ({
      bucket: new Date(at).toISOString(),
      events: counts[index],
      users: Math.round(counts[index] * userRatio),
      sessions: Math.round(counts[index] * sessionRatio),
    })),
    facets: {
      environments: [
        { value: "production", events: issue.events, users: issue.users },
        {
          value: "staging",
          events: Math.max(2, Math.round(issue.events * 0.06)),
          users: Math.max(1, Math.round(issue.users * 0.05)),
        },
      ],
      releases: [
        {
          value: seed.release,
          events: Math.round(issue.events * 0.78),
          users: Math.round(issue.users * 0.76),
        },
        {
          value: "web@2.14.2",
          events: Math.round(issue.events * 0.16),
          users: Math.round(issue.users * 0.17),
        },
        {
          value: "web@2.14.1",
          events: Math.round(issue.events * 0.06),
          users: Math.round(issue.users * 0.07),
        },
      ],
      browsers: [
        {
          value: seed.primaryBrowser,
          events: Math.round(issue.events * 0.56),
          users: Math.round(issue.users * 0.54),
        },
        {
          value: seed.primaryBrowser === "Chrome" ? "Safari" : "Chrome",
          events: Math.round(issue.events * 0.29),
          users: Math.round(issue.users * 0.3),
        },
        {
          value: "Edge",
          events: Math.round(issue.events * 0.1),
          users: Math.round(issue.users * 0.11),
        },
        {
          value: "Firefox",
          events: Math.round(issue.events * 0.05),
          users: Math.round(issue.users * 0.05),
        },
      ],
      deviceTypes: [
        {
          value: seed.primaryDevice,
          events: Math.round(issue.events * 0.64),
          users: Math.round(issue.users * 0.63),
        },
        {
          value: seed.primaryDevice === "desktop" ? "mobile" : "desktop",
          events: Math.round(issue.events * 0.31),
          users: Math.round(issue.users * 0.32),
        },
        {
          value: "tablet",
          events: Math.round(issue.events * 0.05),
          users: Math.round(issue.users * 0.05),
        },
      ],
      countries: [
        {
          value: seed.primaryCountry,
          events: Math.round(issue.events * 0.52),
          users: Math.round(issue.users * 0.51),
        },
        {
          value: seed.primaryCountry === "CN" ? "US" : "CN",
          events: Math.round(issue.events * 0.24),
          users: Math.round(issue.users * 0.25),
        },
        {
          value: "SG",
          events: Math.round(issue.events * 0.14),
          users: Math.round(issue.users * 0.14),
        },
        {
          value: "JP",
          events: Math.round(issue.events * 0.1),
          users: Math.round(issue.users * 0.1),
        },
      ],
    },
  };
}

const SAMPLE_PROFILES = [
  {
    browser: "Chrome",
    browserVersion: "140.0.0",
    os: "macOS",
    osVersion: "15.1",
    deviceType: "desktop",
    country: "CN",
    release: "web@2.14.3",
  },
  {
    browser: "Safari",
    browserVersion: "18.1",
    os: "iOS",
    osVersion: "18.1",
    deviceType: "mobile",
    country: "CN",
    release: "web@2.14.3",
  },
  {
    browser: "Chrome",
    browserVersion: "139.0.0",
    os: "Windows",
    osVersion: "11",
    deviceType: "desktop",
    country: "US",
    release: "web@2.14.3",
  },
  {
    browser: "Edge",
    browserVersion: "140.0.0",
    os: "Windows",
    osVersion: "11",
    deviceType: "desktop",
    country: "SG",
    release: "web@2.14.2",
  },
  {
    browser: "Safari",
    browserVersion: "18.0",
    os: "macOS",
    osVersion: "14.7",
    deviceType: "desktop",
    country: "JP",
    release: "web@2.14.2",
  },
  {
    browser: "Firefox",
    browserVersion: "133.0",
    os: "Linux",
    osVersion: "6.8",
    deviceType: "desktop",
    country: "DE",
    release: "web@2.14.1",
  },
];

function deterministicUuid(prefixHex: string, index: number): string {
  const base = prefixHex
    .replace(/[^0-9a-f]/gi, "")
    .padEnd(24, "0")
    .slice(0, 24);
  const suffix = index.toString(16).padStart(8, "0");
  const hex = `${base}${suffix}`;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function sampleTags(route: string, country: string, index: number) {
  const tags: Record<string, string> = {
    "tag.channel": ["organic_search", "direct", "social", "organic_search", "email", "direct"][
      index
    ],
    "tag.customer_tier": ["plus", "guest", "standard", "standard", "gold", "guest"][index],
  };
  if (route === "/cart" || route === "/checkout")
    tags["tag.cart_size"] = ["2", "1", "3-4", "2", "5+", "1"][index];
  if (route === "/checkout") {
    tags["tag.checkout_variant"] = index === 0 || index === 3 ? "one_page" : "multi_step";
    tags["tag.shipping_method"] = index === 2 || index === 4 ? "express" : "standard";
    tags["tag.payment_method"] =
      country === "CN"
        ? index === 1
          ? "wechat_pay"
          : "alipay"
        : country === "JP"
          ? "paypay"
          : country === "DE"
            ? "paypal"
            : "card";
  }
  return tags;
}

function buildSampleEvent(
  projectId: string,
  seed: MockIssueSeed,
  to: Date,
  index: number,
): EventDetail {
  const profile =
    index === 0
      ? {
          browser: seed.primaryBrowser,
          browserVersion: seed.primaryBrowser === "Safari" ? "18.1" : "140.0.0",
          os: seed.primaryOs,
          osVersion: seed.primaryOs === "iOS" ? "18.1" : seed.primaryOs === "macOS" ? "15.1" : "11",
          deviceType: seed.primaryDevice,
          country: seed.primaryCountry,
          release: seed.release,
        }
      : SAMPLE_PROFILES[index % SAMPLE_PROFILES.length];

  const occurredAt = new Date(to.getTime() - (seed.lastSeenMinutesAgo + index * 19) * 60_000);
  const receivedAt = new Date(occurredAt.getTime() + 420);
  const rawStack =
    demoPlatformKind(projectId) === "flutter"
      ? seed.frames
          .map(
            (frame, i) => `#${i}      ${frame.fn} (${frame.source}:${frame.line}:${frame.column})`,
          )
          .join("\n")
      : [
          `${seed.errorType}: ${seed.title}`,
          ...seed.frames.map(
            (frame) =>
              `    at ${frame.fn} (${frame.bundleUrl}:${frame.bundleLine}:${frame.bundleCol})`,
          ),
        ].join("\n");

  const eventId = deterministicUuid(`${seed.fingerprint.slice(0, 16)}e1`, index + 1);
  const sessionId = deterministicUuid(`${seed.fingerprint.slice(0, 16)}s1`, index + 1);
  const pageId = deterministicUuid(`${seed.fingerprint.slice(0, 16)}p1`, index + 1);

  return {
    projectId,
    eventId,
    timestamp: occurredAt.toISOString(),
    receivedAt: receivedAt.toISOString(),
    environment: "production",
    release: profile.release,
    dist: "prod-261203",
    sessionId,
    visitorId: `vis_${seed.fingerprint.slice(0, 6)}${(1024 + index * 37).toString(16)}`,
    pageId,
    pageUrl: seed.pageUrl,
    route: seed.route,
    browser: profile.browser,
    tags: sampleTags(seed.route, profile.country, index),
    browserVersion: profile.browserVersion,
    os: profile.os,
    osVersion: profile.osVersion,
    deviceType: profile.deviceType,
    country: profile.country,
    errorType: seed.errorType,
    errorMessage: seed.title,
    originalStack: rawStack,
    errorMechanism: seed.mechanism,
    fingerprint: seed.fingerprint,
    fingerprintVersion: 2,
    handled: seed.handled,
    breadcrumbs: seed.breadcrumbs,
    ingestFlags: [],
    availability: {
      stack: true,
      breadcrumbs: true,
      visitor: true,
      release: true,
    },
    relatedApis: [
      {
        eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}a1`, index + 1),
        timestamp: new Date(occurredAt.getTime() - 4800).toISOString(),
        method: "GET",
        url: "/api/v2/checkout/session",
        status: 200,
        durationMs: 94,
        route: seed.route,
      },
      {
        eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}a2`, index + 1),
        timestamp: new Date(occurredAt.getTime() - 1200).toISOString(),
        method: seed.relatedApi.method,
        url: seed.relatedApi.url,
        status: seed.relatedApi.status,
        failure: seed.relatedApi.failure,
        durationMs: seed.relatedApi.durationMs,
        route: seed.route,
      },
      {
        eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}a3`, index + 1),
        timestamp: new Date(occurredAt.getTime() - 420).toISOString(),
        method: "POST",
        url: "/api/v2/telemetry/vitals",
        status: 202,
        durationMs: 38,
        route: seed.route,
      },
    ],
    mappedStack: {
      raw: rawStack,
      status: "mapped",
      frames: seed.frames.map((frame) => ({
        function: frame.fn,
        url: frame.bundleUrl,
        line: frame.bundleLine,
        column: frame.bundleCol,
        original: {
          source: frame.source,
          function: frame.fn,
          line: frame.line,
          column: frame.column,
          sourceContent: frame.sourceContent,
        },
      })),
    },
  };
}

export function mockIssueEvents(
  filters: IssueFilters,
  fingerprint: string,
): { events: EventDetail[]; nextCursor?: string; newerCursor?: string } {
  const seed = findSeed(fingerprint, filters.projectId);
  const events = Array.from({ length: SAMPLE_PROFILES.length }, (_, index) => ({
    ...buildSampleEvent(filters.projectId, seed, filters.to, index),
    environment: filters.environment ?? "production",
  }));
  return { events };
}

export function mockSessionTimeline(event: EventDetail): SessionTimeline {
  const seed = findSeed(event.fingerprint, event.projectId);
  const anchor = Date.parse(event.timestamp);
  const start = new Date(anchor - 4 * 60_000);
  const end = new Date(anchor + 15_000);
  const ts = (offsetSeconds: number) => new Date(anchor + offsetSeconds * 1000).toISOString();

  const events: SessionTimeline["events"] = [
    {
      eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}t0`, 1),
      timestamp: ts(-310),
      kind: "page_view",
      title: tr("进入商城首页"),
      route: "/",
      pageUrl: "https://shop.openrum.dev/",
      pageTitle: "Stride Store",
      environment: event.environment,
      release: event.release,
      attributes: {},
    },
    {
      eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}t0`, 2),
      timestamp: ts(-265),
      kind: "click",
      title: tr("点击「跑步系列」导航入口"),
      route: "/",
      pageUrl: "https://shop.openrum.dev/",
      attributes: { "element.tag": "a", "element.name": "nav-running" },
    },
    {
      eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}t1`, 1),
      timestamp: ts(-225),
      kind: "page_view",
      title: tr("访问商品列表"),
      route: "/category/running",
      pageUrl: "https://shop.openrum.dev/category/running",
      pageTitle: tr("跑步系列 · Stride Store"),
      environment: event.environment,
      release: event.release,
      attributes: {},
    },
    {
      eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}t1`, 2),
      timestamp: ts(-188),
      kind: "click",
      title: tr("点击 Runner Pro 2 卡片"),
      route: "/category/running",
      pageUrl: "https://shop.openrum.dev/category/running",
      attributes: { "element.tag": "a", "element.name": "product-card" },
    },
    {
      eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}t1`, 3),
      timestamp: ts(-162),
      kind: "navigation",
      title: tr("路由切换至 /products/runner-pro-2"),
      route: "/products/:slug",
      pageUrl: "https://shop.openrum.dev/products/runner-pro-2",
      navigationType: "spa",
      attributes: {},
    },
    {
      eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}t1`, 4),
      timestamp: ts(-110),
      kind: "api",
      title: "POST /api/v2/cart/items",
      route: "/products/:slug",
      apiMethod: "POST",
      apiUrl: "/api/v2/cart/items",
      apiStatus: 201,
      durationMs: 118,
      attributes: {},
    },
    {
      eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}t1`, 5),
      timestamp: ts(-68),
      kind: "navigation",
      title: tr("路由切换至 {0}", seed.route),
      route: seed.route,
      pageUrl: seed.pageUrl,
      navigationType: "spa",
      attributes: {},
    },
    {
      eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}t1`, 6),
      timestamp: ts(-34),
      kind: "api",
      title: "GET /api/v2/checkout/session",
      route: seed.route,
      apiMethod: "GET",
      apiUrl: "/api/v2/checkout/session",
      apiStatus: 200,
      durationMs: 94,
      attributes: {},
    },
    {
      eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}t1`, 7),
      timestamp: ts(-14),
      kind: "click",
      title: tr("点击结算确认按钮"),
      route: seed.route,
      pageUrl: seed.pageUrl,
      attributes: { "element.tag": "button", "element.name": "checkout-confirm" },
    },
    {
      eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}t1`, 8),
      timestamp: ts(-4),
      kind: "api",
      title: `${seed.relatedApi.method} ${seed.relatedApi.url}`,
      route: seed.route,
      apiMethod: seed.relatedApi.method,
      apiUrl: seed.relatedApi.url,
      apiStatus: seed.relatedApi.status,
      apiFailure: seed.relatedApi.failure,
      durationMs: seed.relatedApi.durationMs,
      attributes: {},
    },
    {
      eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}t1`, 9),
      timestamp: ts(-1),
      kind: "log",
      title: "checkout state mismatch detected",
      route: seed.route,
      logLevel: "warn",
      logMessage: "checkout state mismatch detected before pricing render",
      logger: "checkout",
      attributes: { "checkout.step": "payment", release: event.release ?? "web@2.14.3" },
    },
    {
      eventId: event.eventId,
      timestamp: event.timestamp,
      kind: "error",
      title: event.errorType,
      route: event.route,
      pageUrl: event.pageUrl,
      errorType: event.errorType,
      errorMessage: event.errorMessage,
      errorMechanism: event.errorMechanism,
      fingerprint: event.fingerprint,
      handled: event.handled,
      attributes: {},
    },
    {
      eventId: deterministicUuid(`${seed.fingerprint.slice(0, 16)}t2`, 1),
      timestamp: ts(6),
      kind: "click",
      title: tr("报错后点击「重新尝试」按钮"),
      route: seed.route,
      pageUrl: seed.pageUrl,
      attributes: { "element.tag": "button", "element.name": "retry-action" },
    },
  ];

  return {
    projectId: event.projectId,
    sessionId: event.sessionId,
    from: start.toISOString(),
    to: end.toISOString(),
    session: {
      sessionId: event.sessionId,
      visitorId: event.visitorId,
      startedAt: start.toISOString(),
      endedAt: end.toISOString(),
      durationSeconds: 240,
      events: events.length,
      pageViews: 3,
      errors: 1,
      apiFailures: seed.relatedApi.status >= 500 || seed.relatedApi.status === 0 ? 1 : 0,
      customEvents: 2,
      environment: event.environment,
      release: event.release,
      browser: event.browser,
      os: event.os,
      deviceType: event.deviceType,
      country: event.country,
      entryRoute: "/category/running",
      exitRoute: seed.route,
      slowestApiMs: seed.relatedApi.durationMs,
    },
    events,
    truncated: false,
    availability: {
      sampled: false,
      expiredLogs: false,
      timelineExact: true,
      replay: false,
    },
  };
}
