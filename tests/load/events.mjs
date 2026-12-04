const REALISTIC_ROUTES = [
  "/",
  "/products",
  "/products/:id",
  "/cart",
  "/checkout",
  "/checkout/payment",
  "/search",
  "/account/orders",
  "/account/orders/:id",
  "/account/profile",
  "/account/security",
  "/dashboard",
  "/dashboard/overview",
  "/dashboard/analytics",
  "/billing",
  "/billing/invoices",
  "/settings/team",
  "/settings/notifications",
  "/settings/api-keys",
  "/docs/quickstart",
  "/docs/sdk",
  "/campaigns/:slug",
  "/checkout/confirm",
  "/support/tickets",
];

const REALISTIC_RELEASES = ["web@2.14.0", "web@2.14.1", "web@2.15.0-rc.1"];

const REALISTIC_APIS = [
  { method: "GET", path: "/api/products", baseMs: 65, size: 8420 },
  { method: "GET", path: "/api/products/featured", baseMs: 55, size: 6120 },
  { method: "GET", path: "/api/search", baseMs: 110, size: 12400 },
  { method: "GET", path: "/api/cart", baseMs: 42, size: 1850 },
  { method: "POST", path: "/api/cart/items", baseMs: 78, size: 960 },
  { method: "PUT", path: "/api/cart/items/qty", baseMs: 64, size: 720 },
  { method: "POST", path: "/api/checkout/validate", baseMs: 145, size: 1320 },
  { method: "POST", path: "/api/checkout/pay", baseMs: 260, size: 1640 },
  { method: "GET", path: "/api/orders", baseMs: 92, size: 7340 },
  { method: "GET", path: "/api/orders/detail", baseMs: 74, size: 3210 },
  { method: "GET", path: "/api/me", baseMs: 28, size: 1120 },
  { method: "PUT", path: "/api/me/profile", baseMs: 84, size: 890 },
  { method: "GET", path: "/api/notifications", baseMs: 49, size: 2450 },
  { method: "GET", path: "/api/recommendations", baseMs: 130, size: 5400 },
  { method: "GET", path: "/api/inventory/check", baseMs: 60, size: 640 },
  { method: "POST", path: "/api/coupons/apply", baseMs: 105, size: 780 },
  { method: "GET", path: "/api/billing/summary", baseMs: 88, size: 2890 },
  { method: "GET", path: "/api/analytics/widgets", baseMs: 195, size: 9600 },
  { method: "POST", path: "/api/events/feedback", baseMs: 54, size: 420 },
  { method: "GET", path: "/api/flags", baseMs: 24, size: 1540 },
];

const REALISTIC_VITALS = [
  { name: "LCP", goodMax: 2500, poorMin: 4000, values: [1280, 1740, 2190, 2860, 4210] },
  { name: "INP", goodMax: 200, poorMin: 500, values: [64, 112, 168, 284, 540] },
  { name: "CLS", goodMax: 0.1, poorMin: 0.25, values: [0.01, 0.04, 0.08, 0.16, 0.31] },
  { name: "FCP", goodMax: 1800, poorMin: 3000, values: [620, 980, 1420, 2150, 3380] },
  { name: "TTFB", goodMax: 800, poorMin: 1800, values: [140, 260, 480, 960, 1940] },
];

const REALISTIC_ERRORS = [
  {
    name: "TypeError",
    message: "Cannot read properties of undefined (reading 'price')",
    file: "checkout/cart-summary.js",
  },
  {
    name: "TypeError",
    message: "Cannot destructure property 'items' of 'response.data' as it is null",
    file: "store/cart-reducer.js",
  },
  {
    name: "ChunkLoadError",
    message: "Loading chunk 412 failed after 2 retries",
    file: "runtime/chunk-loader.js",
  },
  {
    name: "RangeError",
    message: "Invalid time value passed to Intl.DateTimeFormat",
    file: "utils/format-date.js",
  },
  {
    name: "SyntaxError",
    message: "Unexpected token '<', \"<!doctype \"... is not valid JSON",
    file: "network/api-client.js",
  },
  {
    name: "ReferenceError",
    message: "ResizeObserver loop completed with undelivered notifications",
    file: "components/virtual-table.js",
  },
  {
    name: "AbortError",
    message: "The user aborted a request before checkout confirmation",
    file: "checkout/submit-order.js",
  },
  {
    name: "NetworkError",
    message: "Failed to fetch payment gateway session token",
    file: "payments/stripe-bridge.js",
  },
  {
    name: "TypeError",
    message: "e.target.closest is not a function during delegate click",
    file: "analytics/click-tracker.js",
  },
  {
    name: "QuotaExceededError",
    message: "Setting the value of 'draft_cart_v2' exceeded storage quota",
    file: "storage/local-cache.js",
  },
  {
    name: "Error",
    message: "Hydration failed because the server rendered HTML did not match client",
    file: "framework/hydrate-root.js",
  },
  {
    name: "TypeError",
    message: "Failed to execute 'insertBefore' on 'Node': child not found",
    file: "components/modal-portal.js",
  },
  {
    name: "SecurityError",
    message: "Blocked a frame with origin from accessing cross-origin iframe",
    file: "embeds/payment-frame.js",
  },
  {
    name: "Error",
    message: "WebSocket closed abnormally with code 1006 during live updates",
    file: "realtime/socket-client.js",
  },
  {
    name: "TypeError",
    message: "Cannot set properties of null (setting 'scrollTop')",
    file: "components/feed-scroller.js",
  },
  {
    name: "URIError",
    message: "URI malformed while decoding campaign query parameter",
    file: "routing/query-parser.js",
  },
  {
    name: "Error",
    message: "GraphQL response missing required field 'order.invoiceUrl'",
    file: "orders/invoice-viewer.js",
  },
  {
    name: "TypeError",
    message: "Intl.NumberFormat currency code is required with currency style",
    file: "utils/currency.js",
  },
];

const REALISTIC_CUSTOM_EVENTS = [
  "product_viewed",
  "add_to_cart",
  "remove_from_cart",
  "checkout_started",
  "payment_method_selected",
  "search_submitted",
  "filter_applied",
  "coupon_applied",
  "plan_upgraded",
  "export_clicked",
];

const NAVIGATION_TYPES = ["navigate", "route_change", "route_change", "reload", "back_forward"];

function realisticStack(entry, seed) {
  const line = 42 + (seed % 180);
  return [
    `${entry.name}: ${entry.message}`,
    `    at renderSection (https://cdn.load.example.com/assets/${entry.file}:${line}:21)`,
    `    at updateComponent (https://cdn.load.example.com/assets/vendor-react-8f2a1c.js:14209:18)`,
    `    at performUnitOfWork (https://cdn.load.example.com/assets/vendor-react-8f2a1c.js:18641:12)`,
    `    at workLoopSync (https://cdn.load.example.com/assets/vendor-react-8f2a1c.js:18552:5)`,
    `    at renderRootSync (https://cdn.load.example.com/assets/vendor-react-8f2a1c.js:18518:7)`,
    `    at performConcurrentWorkOnRoot (https://cdn.load.example.com/assets/vendor-react-8f2a1c.js:17822:74)`,
    `    at flushActQueue (https://cdn.load.example.com/assets/app-shell-3c9e0b.js:904:19)`,
  ].join("\n");
}

function vitalRating(spec, value) {
  if (value <= spec.goodMax) return "good";
  if (value >= spec.poorMin) return "poor";
  return "needs-improvement";
}

export function pickRealisticPage(runId, basePageURL = "https://load.example.com", seed = 0) {
  // Skew half of traffic toward top 6 core routes and spread the rest across all 24 routes.
  const route =
    seed % 2 === 0 ? REALISTIC_ROUTES[seed % 6] : REALISTIC_ROUTES[seed % REALISTIC_ROUTES.length];
  const resolvedPath = route
    .replace(":id", String(1000 + (seed % 500)))
    .replace(":slug", `spring-${seed % 20}`);
  const origin = basePageURL.replace(/\/$/, "");
  return {
    route,
    url: `${origin}${resolvedPath}?run=${encodeURIComponent(runId)}`,
    release: REALISTIC_RELEASES[seed % REALISTIC_RELEASES.length],
  };
}

export function createLoadEvents(batchSize, now, runId, uuid, workload = "custom", batchSeed = 0) {
  const events = Array.from({ length: batchSize }, (_, index) => ({
    event_id: uuid(),
    type: "custom",
    timestamp: now,
    name: "load_probe",
    attributes: { load_run_id: runId, sequence: String(index) },
    measurements: { batch_size: batchSize },
  }));

  if (workload === "mixed") {
    // Fixed 40% custom, 20% PV, 20% API, 10% vital, 10% error.
    for (let index = 0; index < events.length; index++) {
      const event = events[index];
      const slot = index % 10;
      if (slot < 4) continue;
      delete event.name;
      delete event.measurements;
      delete event.attributes;
      if (slot < 6) Object.assign(event, { type: "page_view", navigation_type: "navigate" });
      else if (slot < 8)
        Object.assign(event, {
          type: "api",
          request: {
            method: "GET",
            url: "https://load.example.com/api/products",
            status: slot === 7 ? 500 : 200,
            duration_ms: 80 + index,
            transfer_size: 2048,
          },
        });
      else if (slot === 8)
        Object.assign(event, {
          type: "web_vital",
          metric: { name: "LCP", value: 1800 + index, rating: "good" },
        });
      else
        Object.assign(event, {
          type: "error",
          error: {
            name: "TypeError",
            message: `Synthetic benchmark error ${index % 3}`,
            stack: "at benchmark (app.js:1:42)",
            handled: false,
          },
        });
    }
  } else if (workload === "realistic") {
    // High-cardinality 40% custom, 20% PV, 20% API, 10% Web Vitals (all 5), 10% errors with multi-frame stacks.
    let customIdx = 0;
    let pvIdx = 0;
    let apiIdx = 0;
    let vitalIdx = 0;
    let errorIdx = 0;
    for (let index = 0; index < events.length; index++) {
      const event = events[index];
      const slot = index % 10;
      if (slot < 4) {
        const n = batchSeed * 7 + customIdx++;
        event.name = REALISTIC_CUSTOM_EVENTS[n % REALISTIC_CUSTOM_EVENTS.length];
        event.attributes = {
          load_run_id: runId,
          plan: n % 3 === 0 ? "pro" : "free",
          region: ["us-east", "eu-west", "ap-east"][n % 3],
        };
        event.measurements = {
          batch_size: batchSize,
          duration_ms: 20 + ((n * 17) % 450),
        };
        continue;
      }
      delete event.name;
      delete event.measurements;
      delete event.attributes;
      if (slot < 6) {
        const n = batchSeed * 5 + pvIdx++;
        Object.assign(event, {
          type: "page_view",
          navigation_type: NAVIGATION_TYPES[n % NAVIGATION_TYPES.length],
        });
      } else if (slot < 8) {
        const n = batchSeed * 11 + apiIdx++;
        const api = REALISTIC_APIS[n % REALISTIC_APIS.length];
        const statusBucket = n % 20;
        const status =
          statusBucket === 0
            ? 500
            : statusBucket === 1
              ? 502
              : statusBucket === 2
                ? 404
                : statusBucket === 3
                  ? 400
                  : api.method === "POST"
                    ? 201
                    : 200;
        Object.assign(event, {
          type: "api",
          request: {
            method: api.method,
            url: `https://load.example.com${api.path}`,
            status,
            duration_ms: api.baseMs + ((n * 19) % 180) + (status >= 500 ? 350 : 0),
            transfer_size: api.size + ((n * 31) % 512),
          },
        });
      } else if (slot === 8) {
        const n = batchSeed * 3 + vitalIdx++;
        const spec = REALISTIC_VITALS[n % REALISTIC_VITALS.length];
        const value = spec.values[Math.floor(n / REALISTIC_VITALS.length) % spec.values.length];
        Object.assign(event, {
          type: "web_vital",
          metric: {
            name: spec.name,
            value,
            rating: vitalRating(spec, value),
            navigation_type: NAVIGATION_TYPES[n % NAVIGATION_TYPES.length],
          },
        });
      } else {
        const n = batchSeed * 7 + errorIdx++;
        const entry = REALISTIC_ERRORS[n % REALISTIC_ERRORS.length];
        Object.assign(event, {
          type: "error",
          error: {
            name: entry.name,
            message: entry.message,
            stack: realisticStack(entry, n * 13),
            handled: n % 4 === 0,
          },
        });
      }
    }
  }

  return events;
}
