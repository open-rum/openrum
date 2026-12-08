// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorldMap } from "./WorldMap";

afterEach(() => {
  cleanup();
});

function renderMap(props: Partial<Parameters<typeof WorldMap>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WorldMap
        values={
          new Map([
            ["US", 100],
            ["CN", 60],
          ])
        }
        label="世界地图"
        describe={(code) => <span>国家 {code}</span>}
        {...props}
      />
    </QueryClientProvider>,
  );
}

describe("WorldMap", () => {
  it("uses soft-edged focus overlay and dims unfocused countries on hover", async () => {
    const onHover = vi.fn();
    renderMap({ onHover });

    await waitFor(() => expect(document.querySelector('[data-country="US"]')).toBeTruthy());
    const us = document.querySelector('[data-country="US"]')!;
    const svg = document.querySelector(".overview-map-svg")!;

    fireEvent.pointerMove(us, { clientX: 120, clientY: 80 });
    expect(svg.getAttribute("data-has-focus")).toBe("true");
    const overlay = document.querySelector('[data-focus-overlay="US"]');
    expect(overlay).toBeTruthy();
    expect(overlay?.getAttribute("stroke")).not.toBe("var(--color-base-content)");
    expect(overlay?.getAttribute("stroke-width")).toBe("0.9");
    expect(onHover).toHaveBeenCalledTimes(1);
    expect(onHover).toHaveBeenLastCalledWith("US");

    // Moving within the same country updates callout transform without re-notifying onHover.
    fireEvent.pointerMove(us, { clientX: 140, clientY: 90 });
    expect(onHover).toHaveBeenCalledTimes(1);
    const callout = document.querySelector(".overview-map-callout") as HTMLElement;
    expect(callout.dataset.mode).toBe("pointer");
    expect(callout.style.transform).toContain("translate3d(");

    fireEvent.pointerLeave(svg);
    expect(svg.getAttribute("data-has-focus")).toBeNull();
    expect(onHover).toHaveBeenLastCalledWith(null);
  });

  it("highlights externally hovered country and anchors its callout", async () => {
    renderMap({ hovered: "CN" });

    await waitFor(() => expect(document.querySelector('[data-country="CN"]')).toBeTruthy());
    expect(document.querySelector('[data-focus-overlay="CN"]')).toBeTruthy();
    const callout = document.querySelector(".overview-map-callout") as HTMLElement;
    expect(callout.dataset.mode).toBe("anchored");
    expect(callout.textContent).toContain("国家 CN");
  });
});
