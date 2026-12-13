// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SessionSignals } from "./SessionSignals";

afterEach(cleanup);

describe("session signals", () => {
  it("highlights errors, api failures, and slow requests", () => {
    const view = render(
      <SessionSignals session={{ errors: 2, apiFailures: 1, slowestApiMs: 1540 }} />,
    );
    expect(view.getByText("2 错误")).toBeTruthy();
    expect(view.getByText("1 次 API 失败")).toBeTruthy();
    expect(view.getByText("慢请求 1.5s")).toBeTruthy();
    expect(view.queryByText("无异常")).toBeNull();
  });

  it.each([{ lcp: 4210 }, { inp: 530 }, { cls: 0.28 }, { poorVitals: 1 }])(
    "marks poor experience for %o",
    (metric) => {
      const view = render(<SessionSignals session={{ errors: 0, apiFailures: 0, ...metric }} />);
      expect(view.getByText("体验较差")).toBeTruthy();
      expect(view.queryByText("—")).toBeNull();
    },
  );
  it("renders a quiet placeholder when no fault signals exist", () => {
    const view = render(
      <SessionSignals session={{ errors: 0, apiFailures: 0, slowestApiMs: 420 }} />,
    );
    expect(view.getByText("—")).toBeTruthy();
    expect(view.queryByText(/慢请求/)).toBeNull();
  });
});
