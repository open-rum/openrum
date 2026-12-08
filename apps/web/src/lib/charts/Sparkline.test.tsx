// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { Sparkline } from "./Sparkline";

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
});

describe("Sparkline", () => {
  it("stays display-only by default", () => {
    const { container } = render(<Sparkline values={[10, 20, 30]} color="var(--color-primary)" />);
    expect(container.querySelector('[data-sparkline-interactive="true"]')).toBeNull();
    expect(container.querySelector('[data-sparkline-tooltip="true"]')).toBeNull();
  });

  it("shows guide line, active dot and formatted tooltip when interactive", () => {
    const { container } = render(
      <Sparkline
        values={[10, null, 30]}
        buckets={["2026-11-08T10:00:00Z", "2026-11-08T11:00:00Z", "2026-11-08T12:00:00Z"]}
        formatValue={(value) => `¥${value}`}
        formatBucket={(bucket) => bucket.slice(11, 16)}
        interactive
        color="var(--color-primary)"
      />,
    );

    const wrapper = container.querySelector('[data-sparkline-interactive="true"]') as HTMLElement;
    wrapper.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 100,
        height: 32,
        right: 100,
        bottom: 32,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    fireEvent.pointerMove(wrapper, { clientX: 95 });
    expect(container.querySelector('[data-sparkline-guide="true"]')).toBeTruthy();
    expect(container.querySelector('[data-sparkline-dot="true"]')).toBeTruthy();
    const tooltip = container.querySelector('[data-sparkline-tooltip="true"]');
    expect(tooltip?.textContent).toContain("12:00");
    expect(tooltip?.textContent).toContain("¥30");

    // Hovering over a null gap snaps to the nearest finite point.
    fireEvent.pointerMove(wrapper, { clientX: 50 });
    expect(container.querySelector('[data-sparkline-tooltip="true"]')).toBeTruthy();

    fireEvent.pointerLeave(wrapper);
    expect(container.querySelector('[data-sparkline-tooltip="true"]')).toBeNull();
  });
});
