import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import type { ErrorEvent } from "@openrum/protocol";
import type { EventInput } from "../src/client.ts";
import { close, init } from "../src/index.ts";
import { ErrorBoundary, captureReactError, reactErrorHandler } from "../src/react.ts";

function recordErrors(): ErrorEvent[] {
  const captured: ErrorEvent[] = [];
  init({
    dsn: "https://test@rum.example.test/ingest",
    configEndpoint: false,
    integrations: [
      {
        name: "record",
        setup(client) {
          client.capture = (event: EventInput) => {
            if (event.type === "error") captured.push(event as ErrorEvent);
          };
        },
      },
    ],
  });
  return captured;
}

afterEach(async () => {
  await close();
  mock.restoreAll();
});

// React 19 production builds; React 18 has the same shape with `in` in development.
const productionStack = `
    at Price (https://shop.example.test/assets/index-a1.js?v=3:40:1210)
    at div
    at Cart (https://shop.example.test/assets/index-a1.js:52:88)`;

void test("the component stack is sent innermost first, without the page's origin or query", () => {
  const errors = recordErrors();
  captureReactError(new TypeError("price is undefined"), { componentStack: productionStack });

  const [event] = errors;
  assert.equal(event?.error.mechanism, "react.error_boundary");
  assert.equal(event?.error.handled, true);
  const crumb = event?.breadcrumbs?.at(-1);
  assert.equal(crumb?.category, "react.component_stack");
  assert.equal(
    crumb?.message,
    "Price (/assets/index-a1.js:40:1210)\ndiv\nCart (/assets/index-a1.js:52:88)",
  );
  assert.deepEqual(crumb?.data, { component: "Price" });
});

void test("Firefox frames and a stack past 512 characters keep whole lines", () => {
  const errors = recordErrors();
  const frames = Array.from(
    { length: 40 },
    (_, index) => `Component${index}@https://a.test/assets/app.js:${index}:1`,
  );
  captureReactError(new Error("deep"), { componentStack: frames.join("\n") });

  const message = errors[0]?.breadcrumbs?.at(-1)?.message ?? "";
  assert.ok(message.length <= 512);
  assert.ok(message.startsWith("Component0 (/assets/app.js:0:1)\nComponent1 "));
  assert.match(message, /\(\/assets\/app\.js:\d+:1\)$/);
});

void test("an error without a component stack is sent without a breadcrumb", () => {
  const errors = recordErrors();
  captureReactError(new Error("no stack"), { componentStack: null });
  assert.equal(errors[0]?.breadcrumbs, undefined);
});

void test("the root handler tells caught from uncaught errors and keeps the console output", () => {
  const errors = recordErrors();
  const logged = mock.method(console, "error", () => undefined);
  const handler = reactErrorHandler();
  handler(new Error("caught"), { componentStack: productionStack, errorBoundary: {} });
  handler(new Error("uncaught"), { componentStack: productionStack });

  assert.deepEqual(
    errors.map((event) => [event.error.message, event.error.mechanism, event.error.handled]),
    [
      ["caught", "react.caught_error", true],
      ["uncaught", "react.root_error", false],
    ],
  );
  assert.equal(logged.mock.callCount(), 2);
});

void test("a callback replaces the console output", () => {
  recordErrors();
  const logged = mock.method(console, "error", () => undefined);
  const seen: unknown[] = [];
  const error = new Error("x");
  reactErrorHandler((value) => seen.push(value))(error, {});
  assert.deepEqual(seen, [error]);
  assert.equal(logged.mock.callCount(), 0);
});

void test("the boundary reports once, calls onError and renders the fallback until reset", () => {
  const errors = recordErrors();
  const handled: Array<[unknown, string]> = [];
  const boundary = new ErrorBoundary({
    children: "children",
    fallback: ({ error, componentStack, resetError }) => {
      assert.equal(typeof resetError, "function");
      return `${(error as Error).message} at ${componentStack.trim().split("\n")[0]}`;
    },
    onError: (error, componentStack) => handled.push([error, componentStack]),
  });
  boundary.setState = (update) => {
    boundary.state = { ...boundary.state, ...(update as object) };
  };
  const error = new Error("render failed");

  boundary.state = { ...boundary.state, ...ErrorBoundary.getDerivedStateFromError(error) };
  boundary.componentDidCatch(error, { componentStack: productionStack });
  // React 19 calls onCaughtError for the same error.
  reactErrorHandler(() => undefined)(error, { componentStack: productionStack, errorBoundary: {} });

  assert.equal(errors.length, 1);
  assert.equal(errors[0]?.error.mechanism, "react.error_boundary");
  assert.deepEqual(handled, [[error, productionStack]]);
  assert.equal(
    boundary.render(),
    "render failed at at Price (https://shop.example.test/assets/index-a1.js?v=3:40:1210)",
  );
  boundary.resetError();
  assert.equal(boundary.render(), "children");
});

void test("nothing is sent and nothing throws before init", () => {
  assert.doesNotThrow(() => captureReactError(new Error("early")));
});
