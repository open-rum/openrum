import { tr } from "@/i18n";
import {
  isNativeSDKPlatform,
  type Organization,
  type OrganizationMember,
  type Project,
} from "@/lib/api/projects";
import type { SessionUser } from "@/lib/auth/session";
import { parseOverviewFilters } from "@/lib/filters/schema";
import { buildBuckets, chooseIntervalSeconds } from "@/features/performance/mockPerformance";
import { queryTerms } from "@/lib/search/query";
import { parseTerm } from "@/lib/search/terms";

export const uuid = (n: number) => `ac0e2026-b118-4904-8021-${String(n).padStart(12, "0")}`;
export const ago = (minutes: number, end = Date.now()) =>
  new Date(end - minutes * 60000).toISOString();
const dates = { createdAt: ago(90 * 1440), updatedAt: ago(245) };
export const organization: Organization = {
  id: uuid(1),
  name: "Acme Commerce",
  slug: "acme",
  role: "owner",
  ...dates,
};
export const project: Project = {
  id: uuid(2),
  organizationId: organization.id,
  name: "Acme Shop",
  description: tr("Runner Pro · 全球运动装备商城"),
  slug: "acme-shop",
  role: "owner",
  sdkPlatform: "react",
  allowedOrigins: ["https://shop.openrum.dev"],
  environment: "production",
  environments: ["production", "staging"],
  retentionDays: 30,
  eventSampleRate: 1,
  apiSampleRate: 1,
  errorSampleRate: 1,
  resourceSampleRate: 0.1,
  ingestRateLimit: null,
  defaultIngestRateLimit: 5000,
  overLimitBehavior: "reject",
  revenueCurrency: "USD",
  status: "active",
  ...dates,
};
export const organizations = [
  organization,
  { ...organization, id: uuid(3), name: "Nova Studio", slug: "nova" },
  { ...organization, id: uuid(4), name: "Orbit Labs", slug: "orbit" },
];

function example(
  id: number,
  org: number,
  name: string,
  sdkPlatform: Project["sdkPlatform"],
  volume: number,
  errors: number,
  latency: number,
  description = "",
) {
  const slug = name.toLowerCase().replaceAll(" ", "-");
  const native = isNativeSDKPlatform(sdkPlatform);
  const item: Project = {
    ...project,
    id: uuid(id),
    organizationId: organizations[org].id,
    name,
    slug,
    sdkPlatform,
    description,
    allowedOrigins: native ? [] : ["https://" + slug + ".openrum.dev"],
  };
  return { item, slot: id - 4, volume, errors, latency, phase: (id * 0.618) % 1 };
}

// Stable IDs and profiles survive reordering and fresh-tab event links.
export const examples = [
  { item: project, slot: 0, volume: 1, errors: 1, latency: 1, phase: 0 },
  example(14, 0, "Acme HarmonyOS", "harmonyos", 1.12, 0.94, 1.03, "Runner Pro · HarmonyOS"),
  example(5, 0, "Acme iOS", "ios", 1.25, 0.85, 0.92, tr("Runner Pro · iOS 原生客户端")),
  example(6, 0, "Acme Android", "android", 1.55, 1.35, 1.18, tr("Runner Pro · Android 原生客户端")),
  example(
    11,
    0,
    "Acme React Native",
    "react-native",
    1.35,
    1.05,
    1.06,
    tr("Runner Pro · React Native 跨端客户端"),
  ),
  example(
    13,
    0,
    "Acme Flutter",
    "flutter",
    1.18,
    0.91,
    1.02,
    tr("Runner Pro · Flutter 跨端客户端"),
  ),
  example(
    12,
    0,
    "Acme 微信小程序",
    "wechat-miniprogram",
    1.4,
    0.95,
    0.98,
    tr("Runner Pro · 微信小程序商城"),
  ),
  example(7, 1, "Marketing", "nextjs", 0.8, 0.45, 0.85),
  example(8, 1, "Developer Docs", "vue", 0.3, 0.65, 0.62),
  example(9, 2, "Analytics", "react", 0.6, 1.35, 1.24),
  example(10, 2, "Internal Tools", "angular", 0.05, 3.2, 1.12),
];
export function profile(id: string) {
  return examples.find(({ item }) => item.id === id) ?? examples[0];
}

export type MobileDemoPlatform = keyof typeof MOBILE_DEMO_SPECS;

export function demoPlatformKind(id?: string): "web" | MobileDemoPlatform {
  const platform = id ? profile(id).item.sdkPlatform : project.sdkPlatform;
  return platform === "ios" ||
    platform === "android" ||
    platform === "harmonyos" ||
    platform === "flutter" ||
    platform === "react-native" ||
    platform === "wechat-miniprogram"
    ? platform
    : "web";
}

export const harmonyFailures = [
  {
    type: "BusinessError",
    fn: "submitOrder",
    file: "Checkout.ets",
    message: "Order submission failed",
  },
  { type: "TypeError", fn: "loadCart", file: "Cart.ets", message: "Missing cart item" },
  { type: "RangeError", fn: "selectSize", file: "Product.ets", message: "Invalid size index" },
];
export const flutterFailures = [
  {
    type: "StateError",
    message: "Cart is empty",
    fn: "CheckoutController.submit",
    file: "checkout.dart",
  },
  {
    type: "FormatException",
    message: "Invalid payment response",
    fn: "Payment.fromJson",
    file: "payment.dart",
  },
  {
    type: "FlutterError",
    message: "A RenderFlex overflowed by 12 pixels",
    fn: "ProductCard.build",
    file: "product_card.dart",
  },
  {
    type: "RangeError",
    message: "Selected item is no longer available",
    fn: "Cart.removeAt",
    file: "cart.dart",
  },
  {
    type: "TimeoutException",
    message: "Search timed out",
    fn: "SearchController.load",
    file: "search.dart",
  },
  {
    type: "SocketException",
    message: "Connection reset by peer",
    fn: "OrderService.refresh",
    file: "orders.dart",
  },
  {
    type: "ArgumentError",
    message: "Missing profile identifier",
    fn: "Profile.load",
    file: "profile.dart",
  },
  {
    type: "StateError",
    message: "No matching address",
    fn: "CheckoutController.selectAddress",
    file: "checkout.dart",
  },
  {
    type: "FormatException",
    message: "Invalid price",
    fn: "Product.fromJson",
    file: "product.dart",
  },
  {
    type: "FlutterError",
    message: "setState() called after dispose()",
    fn: "CartView.update",
    file: "cart.dart",
  },
];

export const MOBILE_DEMO_SPECS = {
  ios: {
    os: "iOS",
    releases: ["ios@3.8.0", "ios@3.7.4", "ios@3.7.0"],
    osVersions: ["18.3", "18.2", "17.6", "17.5"],
    deviceModels: [
      "iPhone17,1 (iPhone 16 Pro)",
      "iPhone16,2 (iPhone 15 Pro Max)",
      "iPhone15,2 (iPhone 14 Pro)",
      "iPhone14,5 (iPhone 13)",
      "iPad14,3 (iPad Pro)",
    ],
    routes: [
      "HomeViewController",
      "ProductDetailView",
      "CheckoutSheet",
      "CartViewController",
      "SearchView",
      "OrderTrackingView",
      "ProfileSettingsView",
    ],
  },
  android: {
    os: "Android",
    releases: ["android@3.8.0", "android@3.7.4", "android@3.7.0"],
    osVersions: ["15", "14", "13", "12"],
    deviceModels: [
      "Pixel 9 Pro",
      "SM-S928B (Galaxy S24 Ultra)",
      "24031PN0DC (Xiaomi 14)",
      "CPH2581 (OnePlus 12)",
      "SM-A556E (Galaxy A55)",
    ],
    routes: [
      "HomeActivity",
      "ProductDetailFragment",
      "CheckoutActivity",
      "CartFragment",
      "SearchActivity",
      "OrderTrackingFragment",
      "ProfileActivity",
    ],
  },
  "react-native": {
    os: "iOS",
    releases: ["rn@2.4.0", "rn@2.3.2", "rn@2.3.0"],
    osVersions: ["iOS 18.3", "Android 15", "iOS 17.6", "Android 14"],
    deviceModels: [
      "iPhone17,1 (iPhone 16 Pro)",
      "Pixel 9 Pro",
      "iPhone16,2 (iPhone 15 Pro Max)",
      "SM-S928B (Galaxy S24 Ultra)",
      "24031PN0DC (Xiaomi 14)",
    ],
    routes: [
      "/Home",
      "/ProductDetail",
      "/Checkout",
      "/Cart",
      "/Search",
      "/OrderTracking",
      "/Profile",
    ],
  },
  harmonyos: {
    os: "HarmonyOS",
    releases: ["3.8.0", "3.7.4", "3.7.0"],
    osVersions: ["5.1", "5.0", "6.0"],
    deviceModels: ["HUAWEI Mate 70", "HUAWEI Pura 80", "HUAWEI Mate 80"],
    routes: ["/home", "/product", "/checkout", "/cart", "/search", "/orders", "/profile"],
  },
  flutter: {
    os: "iOS",
    releases: ["shop-42", "shop-41", "shop-40"],
    osVersions: ["iOS 18.3", "Android 15", "iOS 17.6", "Android 14", "HarmonyOS 5.1"],
    deviceModels: [
      "iPhone 16 Pro",
      "Pixel 9 Pro",
      "iPhone 15 Pro Max",
      "Galaxy S24 Ultra",
      "Xiaomi 14",
      "HUAWEI Mate 70",
    ],
    routes: ["/home", "/product", "/checkout", "/cart", "/search", "/orders", "/profile"],
  },
  "wechat-miniprogram": {
    os: "iOS",
    releases: ["wxmp@1.5.0", "wxmp@1.4.2", "wxmp@1.4.0"],
    osVersions: ["iOS 18.3", "Android 14", "HarmonyOS 4.2", "macOS 15.2"],
    deviceModels: [
      "iPhone 16 Pro",
      "HUAWEI Mate 60 Pro",
      "Xiaomi 14",
      "iPhone 15 Pro Max",
      "MacBook Pro",
    ],
    routes: [
      "/pages/home/index",
      "/pages/product/detail",
      "/subpkg/checkout/index",
      "/pages/cart/index",
      "/pages/search/index",
      "/subpkg/order/tracking",
      "/pages/profile/index",
    ],
  },
} as const;

export const members: OrganizationMember[] = ["Alex Chen", "Mia Lin", "Evan Park", "Riley Tan"].map(
  (displayName, i) => ({
    displayName,
    userId: uuid(10 + i),
    email: displayName.split(" ")[0].toLowerCase() + "@acme.example",
    role: i === 0 ? "owner" : i === 1 ? "admin" : "member",
    ...dates,
  }),
);
export const user: SessionUser = {
  ...members[0],
  instanceRole: "instance_owner",
  accessStatus: "approved",
  hasPassword: true,
};

export function range(q: URLSearchParams, id = project.id) {
  const filters = parseOverviewFilters(id, q);
  const { from, to } = filters;
  const intervalSeconds = chooseIntervalSeconds(from, to);
  const buckets = buildBuckets(from, to, intervalSeconds);
  const scale =
    profile(id).volume *
    ((to.getTime() - from.getTime()) / 86400000) *
    (filters.environment === "staging" ? 0.08 : 1);
  return {
    filters,
    scale,
    intervalSeconds,
    buckets: buckets.map((t) => new Date(t).toISOString()),
    window: { from: from.toISOString(), to: to.toISOString() },
  };
}

export const countries = ["US", "CN", "JP", "GB", "DE", "CA"];
export const browsers = ["Chrome", "Safari", "Edge", "Firefox"];
export const routes = [
  "/checkout",
  "/cart",
  "/products/:slug",
  "/collections/running",
  "/",
  "/account/orders",
  "/search",
  "/thanks",
  "/account",
  "/help",
];
export function visitor(i: number, environment = "production") {
  const deviceType = ["mobile", "desktop", "desktop", "mobile", "tablet"][i % 5];
  return {
    sessionId: uuid((environment === "staging" ? 1100 : 100) + i),
    userId: i % 4 === 3 ? "" : "C-" + (84302 + i),
    visitorId: "visitor-" + (73045 + i),
    browser: browsers[i % 4],
    deviceType,
    os: deviceType === "desktop" ? "macOS" : i % 2 ? "iOS" : "Android",
    country: countries[i % 6],
    release: "web@2.14." + (3 - (i % 3)),
    environment,
  };
}

export function matches(q: URLSearchParams, fields: Record<string, string | number | undefined>) {
  return queryTerms(q.get("q") ?? "").every((raw) => {
    const term = parseTerm(raw);
    if (!term) return true;
    const { field, operator, negated, values } = term;
    const actual = String(
      field ? (fields[field] ?? "") : Object.values(fields).join(" "),
    ).toLowerCase();
    const hit =
      operator === "has"
        ? !!actual
        : values.some((value) => {
            const v = value.toLowerCase();
            if (!field || operator === "contains") return actual.includes(v);
            if (operator === "prefix") return actual.startsWith(v);
            if (operator === "suffix") return actual.endsWith(v);
            const n =
              parseFloat(v) *
              (v.endsWith("ms") ? 0.001 : v.endsWith("m") ? 60 : v.endsWith("h") ? 3600 : 1);
            switch (operator) {
              case "gt":
                return Number(actual) > n;
              case "gte":
                return Number(actual) >= n;
              case "lt":
                return Number(actual) < n;
              case "lte":
                return Number(actual) <= n;
              default:
                return field === "attributes.device.model"
                  ? actual === v
                  : actual.split(",").includes(v);
            }
          });
    return negated !== hit;
  });
}

export function mapNativeRoute(
  route: string | undefined,
  kind: MobileDemoPlatform,
): string | undefined {
  if (!route) return route;
  const spec = MOBILE_DEMO_SPECS[kind];
  if ((spec.routes as readonly string[]).includes(route)) return route;
  const idx = routes.indexOf(route);
  return spec.routes[(idx >= 0 ? idx : route.length) % spec.routes.length];
}

export function clientAttributeOptions(
  kind: ReturnType<typeof demoPlatformKind>,
): Record<string, readonly string[]> {
  if (kind === "web") return {};
  return {
    "attributes.device.model": MOBILE_DEMO_SPECS[kind].deviceModels,
    ...(kind === "wechat-miniprogram" && {
      "attributes.tag.wx.version": ["8.0.55", "8.0.54", "8.0.53"],
      "attributes.tag.wx.library": ["3.7.0", "3.6.6", "3.6.5"],
      "attributes.tag.wx.scene": ["1007", "1011", "1089", "1005", "1008"],
    }),
  };
}

// Give list rows stable platform values even when paging or opening a single log.
export function clientRow(
  kind: Exclude<ReturnType<typeof demoPlatformKind>, "web">,
  index: number,
  route: string,
) {
  const spec = MOBILE_DEMO_SPECS[kind];
  const attributes: Record<string, string> = {};
  for (const [field, values] of Object.entries(clientAttributeOptions(kind))) {
    attributes[field.slice("attributes.".length)] = values[index % values.length]!;
  }
  const model = attributes["device.model"];
  const os =
    kind === "ios" || kind === "android"
      ? spec.os
      : /^iPhone|^iPad/.test(model)
        ? "iOS"
        : model.startsWith("Mac")
          ? "macOS"
          : model.startsWith("HUAWEI")
            ? "HarmonyOS"
            : "Android";
  return {
    attributes,
    os,
    deviceType: model.startsWith("iPad") ? "tablet" : os === "macOS" ? "desktop" : "mobile",
    release: spec.releases[index % spec.releases.length],
    route: mapNativeRoute(route, kind) ?? route,
  };
}
