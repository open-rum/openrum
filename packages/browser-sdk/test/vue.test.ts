import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import type { ErrorEvent } from "@openrum/protocol";
import type { App, ComponentPublicInstance } from "vue";
import type { EventInput } from "../src/client.ts";
import { close, getClient, init } from "../src/index.ts";
import { openRUMVue } from "../src/vue.ts";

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

function fakeApp(errorHandler?: App["config"]["errorHandler"]) {
  return { config: { errorHandler } } as unknown as App;
}

function instance(options: object, parent?: ComponentPublicInstance) {
  return { $options: options, $parent: parent ?? null } as unknown as ComponentPublicInstance;
}

afterEach(async () => {
  await close();
  mock.restoreAll();
});

void test("reports the component trace and decodes a production info code", () => {
  const errors = recordErrors();
  mock.method(console, "error", () => undefined);
  const app = fakeApp();
  openRUMVue.install(app);
  const root = instance({});
  const page = instance({ name: "CheckoutPage" }, root);
  const price = instance({ __name: "PriceTag" }, page);

  app.config.errorHandler!(
    new TypeError("price is undefined"),
    price,
    "https://vuejs.org/error-reference/#runtime-1",
  );

  const [event] = errors;
  assert.equal(event?.error.mechanism, "vue.error_handler");
  assert.equal(event?.error.handled, false);
  const crumb = event?.breadcrumbs?.at(-1);
  assert.equal(crumb?.category, "vue");
  assert.equal(crumb?.message, "Error in render function of PriceTag < CheckoutPage < Root");
  assert.deepEqual(crumb?.data, { component: "PriceTag", info: "render function" });
});

void test("development info strings and lifecycle codes are kept readable", () => {
  const errors = recordErrors();
  mock.method(console, "error", () => undefined);
  const app = fakeApp();
  openRUMVue.install(app);
  app.config.errorHandler!(new Error("a"), null, "watcher callback");
  app.config.errorHandler!(new Error("b"), null, "https://vuejs.org/error-reference/#runtime-m");

  assert.deepEqual(
    errors.map((event) => event.breadcrumbs?.at(-1)?.message),
    ["Error in watcher callback", "Error in mounted hook"],
  );
});

void test("the earlier handler still runs, and replaces the console output", () => {
  const errors = recordErrors();
  const logged = mock.method(console, "error", () => undefined);
  const calls: unknown[][] = [];
  const app = fakeApp((...args) => {
    calls.push(args);
  });
  openRUMVue.install(app);
  const error = new Error("handled by the app");
  app.config.errorHandler!(error, null, "setup function");

  assert.equal(errors.length, 1);
  assert.deepEqual(calls, [[error, null, "setup function"]]);
  assert.equal(logged.mock.callCount(), 0);
});

void test("without an earlier handler the error is logged as Vue would, unless turned off", () => {
  recordErrors();
  const logged = mock.method(console, "error", () => undefined);
  const app = fakeApp();
  openRUMVue.install(app);
  app.config.errorHandler!(new Error("logged"), null, "");
  const quiet = fakeApp();
  openRUMVue.install(quiet, { logErrors: false });
  quiet.config.errorHandler!(new Error("quiet"), null, "");

  assert.equal(logged.mock.callCount(), 1);
});

void test("an earlier handler that rethrows to the window does not send the error twice", () => {
  const errors = recordErrors();
  const error = new Error("rethrown");
  const app = fakeApp(() => {
    throw error;
  });
  openRUMVue.install(app);
  assert.throws(() => app.config.errorHandler!(error, null, ""));
  assert.equal(errors.length, 1);
  // The window listener, which the browser calls next, finds it already claimed.
  assert.equal(getClient()?.claimError(error), false);
});
