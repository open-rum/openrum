// Example data for the MCP floor. Every number here is illustrative, not a measurement, and
// stays consistent with the rest of the home page (ISS-2187, v1.4.2, /api/cart, /checkout).
// Tool names must match the read tools served by the API's /mcp endpoint.

export type CodeFile = { path: string; start: number; lines: string[] };

type Tool = { name: string; local?: boolean };

export type Scene = {
  chip: string;
  prompt: string;
  tools: Tool[];
  file: CodeFile;
  hit: number;
  note: string;
  fix?: [number, string];
  found: string;
  done: string;
};

const t = (name: string): Tool => ({ name });
const local = (name: string): Tool => ({ name, local: true });

export const homeFile: CodeFile = {
  path: "src/checkout/CheckoutPage.tsx",
  start: 1,
  lines: [
    'import { useState } from "react";',
    'import { useCart } from "../cart/useCart";',
    'import { renderItems } from "../cart/renderItems";',
    'import { submitCheckout } from "./submit";',
    "",
    "export function CheckoutPage() {",
    "  const cart = useCart();",
    "  const [pending, setPending] = useState(false);",
    "",
    "  async function onSubmit() {",
    "    setPending(true);",
    "    await submitCheckout(cart.order);",
    "  }",
    "",
    "  return (",
    '    <main className="checkout">',
    '      <ul className="checkout-items">{renderItems(cart)}</ul>',
    "      <PayButton pending={pending} onClick={onSubmit} />",
    "    </main>",
    "  );",
    "}",
  ],
};

const payFile: CodeFile = {
  path: "src/api/pay.ts",
  start: 12,
  lines: [
    'import { http } from "../lib/http";',
    'import type { Order, PayResult } from "../checkout/types";',
    "",
    "export async function payOrder(order: Order) {",
    "  const payload = { orderId: order.id, method: order.payMethod };",
    '  const res = await http.post("/api/pay", payload);',
    "  return res.data as PayResult;",
    "}",
    "",
    "export async function payStatus(orderId: string) {",
    "  const res = await http.get(`/api/pay/${orderId}`);",
    "  return res.data as PayResult;",
    "}",
    "",
    "export async function cancelPay(orderId: string) {",
    "  await http.post(`/api/pay/${orderId}/cancel`);",
    "}",
  ],
};

const renderFile = (emptyHint: string): CodeFile => ({
  path: "src/cart/renderItems.ts",
  start: 101,
  lines: [
    "}",
    "",
    `const EMPTY_HINT = "${emptyHint}";`,
    "",
    "function formatLine(item: CartLine) {",
    "  const total = formatMoney(item.price * item.qty, item.currency);",
    "  return `${item.title} × ${item.qty}  ${total}`;",
    "}",
    "",
    "export function cartCount(cart: CartState) {",
    "  return cart.payload.items?.length ?? 0;",
    "}",
    "",
    "/** Lines shown in the cart drawer and on /checkout. */",
    "export function renderItems(cart: CartState) {",
    '  const currency = cart.currency ?? "CNY";',
    "  const items = cart.payload.items;",
    "  return items.map((item) => formatLine(item));",
    "}",
    "",
    "export function renderEmpty() {",
    "  return EMPTY_HINT;",
    "}",
    "",
    "export function renderTotal(cart: CartState) {",
    "  return formatMoney(cart.total, cart.currency);",
    "}",
  ],
});

const cartApiFile: CodeFile = {
  path: "src/api/cart.ts",
  start: 24,
  lines: [
    'import { http } from "../lib/http";',
    'import type { CartState } from "../cart/types";',
    "",
    "export async function addToCart(sku: string, qty = 1) {",
    '  const res = await http.post("/api/cart", { sku, qty });',
    "  return res.data as CartState;",
    "}",
    "",
    "export async function removeLine(lineId: string) {",
    "  await http.delete(`/api/cart/lines/${lineId}`);",
    "}",
    "",
    "export async function loadCart(id: string) {",
    "  // Inventory is shown next to every line on /checkout.",
    "  const res = await http.get(`/api/cart/${id}`, {",
    '    params: { expand: "inventory,promotions" },',
    "  });",
    "  return res.data as CartState;",
    "}",
    "",
    "export async function applyCoupon(id: string, code: string) {",
    "  const res = await http.post(`/api/cart/${id}/coupon`, { code });",
    "  return res.data as CartState;",
    "}",
  ],
};

const submitFile: CodeFile = {
  path: "src/checkout/submit.ts",
  start: 46,
  lines: [
    'import { payOrder } from "../api/pay";',
    'import { saveDraft } from "./draft";',
    'import { track } from "../lib/track";',
    'import type { Order } from "./types";',
    "",
    "/** Called by the pay button on /checkout. */",
    "export async function submitCheckout(order: Order) {",
    "  validate(order);",
    '  track("checkout_submit", { items: order.lines.length });',
    "",
    "  await saveDraft(order);",
    "  // Keep the cart editable while the order is being paid.",
    "  const payload = structuredClone(order);",
    "  const result = await payOrder(payload);",
    '  track("checkout_success", { orderId: order.id });',
    "  return result;",
    "}",
    "",
    "function validate(order: Order) {",
    '  if (!order.lines.length) throw new CheckoutError("empty");',
    "}",
  ],
};

const useCartFile: CodeFile = {
  path: "src/cart/useCart.ts",
  start: 26,
  lines: [
    'import { useEffect } from "react";',
    'import { logger } from "../lib/logger";',
    'import { useStore } from "../store";',
    "",
    "const INVENTORY_TTL = 5 * 60_000;",
    "",
    "export function useCart() {",
    "  const cart = useStore((s) => s.cart);",
    "  const checkedAt = useStore((s) => s.inventoryCheckedAt);",
    "  useInventoryRefresh(cart.id, INVENTORY_TTL);",
    "",
    "  useEffect(() => {",
    "    if (Date.now() - checkedAt > 60_000) {",
    '      logger.warn("cart: inventory stale", { age: Date.now() - checkedAt });',
    "    }",
    "  }, [checkedAt]);",
    "",
    "  return cart;",
    "}",
  ],
};

export const tree: [depth: number, name: string, path?: string][] = [
  [0, "src"],
  [1, "api"],
  [2, "cart.ts", "src/api/cart.ts"],
  [2, "pay.ts", "src/api/pay.ts"],
  [1, "cart"],
  [2, "renderItems.ts", "src/cart/renderItems.ts"],
  [2, "useCart.ts", "src/cart/useCart.ts"],
  [1, "checkout"],
  [2, "CheckoutPage.tsx", "src/checkout/CheckoutPage.tsx"],
  [2, "submit.ts", "src/checkout/submit.ts"],
  [1, "lib"],
  [2, "http.ts"],
  [2, "logger.ts"],
  [0, "package.json"],
];

// The six turns share their tools, files and lines; only the words differ by language.
const shape = (emptyHint: string) =>
  [
    {
      tools: [t("list_sessions"), t("get_session"), t("list_failed_requests"), t("search_logs")],
      file: payFile,
      hit: 17,
      fix: [17, '  const res = await http.post("/api/pay", payload, { timeout: 10_000 });'],
    },
    {
      tools: [t("search_issues"), t("get_issue"), t("get_event")],
      file: renderFile(emptyHint),
      hit: 118,
      fix: [117, "  const items = cart.payload?.items ?? [];"],
    },
    {
      tools: [t("list_metrics"), t("query_metrics"), t("list_slow_resources"), local("Grep")],
      file: cartApiFile,
      hit: 38,
    },
    {
      tools: [t("list_releases"), t("run_funnel"), t("search_issues"), t("get_event")],
      file: submitFile,
      hit: 58,
      fix: [58, "  const payload = JSON.parse(JSON.stringify(order));"],
    },
    {
      tools: [t("search_logs"), t("list_releases"), local("Grep")],
      file: useCartFile,
      hit: 39,
    },
    {
      tools: [t("run_funnel"), t("get_journeys"), t("list_failed_requests")],
      file: cartApiFile,
      hit: 45,
    },
  ] as const;

type Words = Pick<Scene, "chip" | "prompt" | "note" | "found" | "done">;

const zhWords: Words[] = [
  {
    chip: "用户说付款一直卡住",
    prompt: "用户投诉付款一直卡住，user.id 1024，帮我看看他发生了什么",
    note: "POST /api/pay · 今天 41 次超时 · 38 位用户",
    found:
      "他 09:16 提交订单后，<code>POST /api/pay</code> 连续 3 次等满 30 秒超时，按钮一直转圈。同一时段另有 37 位用户遇到同样的超时。",
    done: "已给支付请求加 10 秒超时，超时后提示重试。网关那段时间的状态还需要后端确认。",
  },
  {
    chip: "修掉影响最多的报错",
    prompt: "哪个报错影响的用户最多？直接帮我修掉",
    note: "1,284 次 · 412 位用户 · 首次 v1.4.2",
    found:
      "<b>ISS-2187</b> 影响最多：412 位用户、1,284 次，首次出现于 v1.4.2。堆栈指向 <code>renderItems.ts:118</code>。",
    done: "已改第 117 行：购物车为空时 <code>items</code> 回退为空数组。要我补一条测试吗？",
  },
  {
    chip: "本周最慢的页面和接口",
    prompt: "这周哪个页面最慢，慢在哪个接口？",
    note: "GET /api/cart · P95 468 ms · 上周 182 ms",
    found:
      "<b>/checkout</b> 最慢：LCP P75 2.9 s。首屏在等 <code>GET /api/cart</code>，P95 从 182 ms 涨到 468 ms。",
    done: "第 39 行一次带上了库存和优惠，库存可以等首屏渲染后再取。要我拆成两个请求吗？",
  },
  {
    chip: "发版后 Safari 结算掉了",
    prompt: "昨晚发版后，Safari 用户的结算成功率为什么掉了？",
    note: "Safari ≤ 15.3 · 213 位用户 · 首次 v1.4.3",
    found:
      "v1.4.3 后 Safari 15 的结算漏斗在「提交」一步从 96.1% 掉到 88.4%。同期新增 <b>ISS-2240</b>：<code>structuredClone</code> 在 Safari 15.4 之前不存在。",
    done: "已把第 58 行换成 JSON 拷贝，订单里没有 Date 或 Map，结果一致。",
  },
  {
    chip: "日志里的新警告",
    prompt: "最近 24 小时，日志里冒出了哪些新警告？",
    note: "warn · 24 小时 1,920 条 · 首次 v1.4.2",
    found:
      "新增最多的是 <code>cart: inventory stale</code>，24 小时 1,920 条，从 v1.4.2 开始出现。",
    done: "库存超过 60 秒没刷新就会报这条，而 v1.4.2 把第 30 行的刷新间隔改成了 5 分钟。要我改回 30 秒吗？",
  },
  {
    chip: "结算漏斗哪一步流失最多",
    prompt: "结算漏斗里，用户最多在哪一步放弃？",
    note: "POST /api/cart/:id/coupon · 422 · 本周 2,310 次",
    found:
      "「确认订单 → 支付」流失最多，本周 31% 的用户停在这一步。他们离开前最常见的动作是使用优惠券，接口返回 422。",
    done: "优惠券校验失败时第 45 行的请求抛出异常，页面没有提示，一直停在加载状态。要我加上错误提示吗？",
  },
];

const enWords: Words[] = [
  {
    chip: "Stuck at payment",
    prompt: "A customer says payment keeps hanging. user.id 1024 — what happened to them?",
    note: "POST /api/pay · 41 timeouts today · 38 users",
    found:
      "After placing the order at 09:16, <code>POST /api/pay</code> timed out three times at 30 s each while the button kept spinning. 37 other users hit the same timeout in that window.",
    done: "Added a 10 s timeout to the payment request with a retry prompt. The gateway's state at the time still needs a backend check.",
  },
  {
    chip: "Fix the top error",
    prompt: "Which error hits the most users? Just fix it.",
    note: "1,284 events · 412 users · first seen v1.4.2",
    found:
      "<b>ISS-2187</b> hits the most: 412 users and 1,284 events, first seen in v1.4.2. The stack points at <code>renderItems.ts:118</code>.",
    done: "Changed line 117 so <code>items</code> falls back to an empty array when the cart is empty. Want a test for it?",
  },
  {
    chip: "Slowest page",
    prompt: "Which page was slowest this week, and which API is to blame?",
    note: "GET /api/cart · P95 468 ms · 182 ms last week",
    found:
      "<b>/checkout</b>, at LCP P75 2.9 s. First paint waits on <code>GET /api/cart</code>, whose P95 went from 182 ms to 468 ms.",
    done: "Line 39 fetches inventory and promotions in one call, and inventory can wait until after first paint. Split it into two requests?",
  },
  {
    chip: "Safari checkout drop",
    prompt: "Why did Safari checkout success drop after last night's release?",
    note: "Safari ≤ 15.3 · 213 users · first seen v1.4.3",
    found:
      "Since v1.4.3, Safari 15's checkout funnel falls from 96.1% to 88.4% at the submit step. New in that release: <b>ISS-2240</b>, because <code>structuredClone</code> doesn't exist before Safari 15.4.",
    done: "Swapped line 58 for a JSON copy. Orders hold no Date or Map values, so the result is the same.",
  },
  {
    chip: "New log warnings",
    prompt: "What new warnings showed up in the logs in the last 24 hours?",
    note: "warn · 1,920 in 24 h · first seen v1.4.2",
    found:
      "The loudest newcomer is <code>cart: inventory stale</code>: 1,920 in 24 hours, starting with v1.4.2.",
    done: "It fires once inventory is over 60 s old, and v1.4.2 raised the refresh interval on line 30 to 5 minutes. Set it back to 30 s?",
  },
  {
    chip: "Checkout drop-off",
    prompt: "Where in the checkout funnel do we lose the most users?",
    note: "POST /api/cart/:id/coupon · 422 · 2,310 this week",
    found:
      "<b>Confirm order → Pay</b>: 31% stop there this week. Their last action is usually applying a coupon, which comes back 422.",
    done: "When a coupon fails validation, the request on line 45 throws and the page sits on a spinner with no message. Add an error message?",
  },
];

export function scenes(zh: boolean): Scene[] {
  const words = zh ? zhWords : enWords;
  return shape(zh ? "购物车是空的" : "Your cart is empty").map((s, i) => ({
    ...words[i],
    tools: [...s.tools],
    file: s.file,
    hit: s.hit,
    fix: "fix" in s ? [s.fix[0], s.fix[1]] : undefined,
  }));
}

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const TOKEN =
  /(\/\/.*$|\/\*\*.*?\*\/)|("[^"]*"|`[^`]*`)|\b(import|from|export|function|const|return|async|await|type|as|if|new|throw)\b/g;

/** A deliberately quiet highlighter: comments, strings and keywords only. */
export function highlight(code: string): string {
  let out = "";
  let last = 0;
  for (const m of code.matchAll(TOKEN)) {
    out += escape(code.slice(last, m.index));
    const cls = m[1] ? "c" : m[2] ? "s" : "k";
    out += `<span class="${cls}">${escape(m[0])}</span>`;
    last = m.index! + m[0].length;
  }
  return out + escape(code.slice(last)) || " ";
}
