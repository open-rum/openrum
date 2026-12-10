// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CountryBreakdown } from "./CountryBreakdown";

afterEach(cleanup);

const stats = {
  loads: 10,
  estimated: 100,
  failures: 1,
  failureRate: 0.01,
  cacheHits: 0,
  sizedLoads: 0,
  cacheHitRate: null,
  p50: null,
  p75: null,
  p95: 300,
  transferBytes: 0,
  avgTransferBytes: null,
  sufficient: false,
};

it("selects a country from the ranking", () => {
  const onSelect = vi.fn();
  render(
    <CountryBreakdown
      countries={[
        { country: "US", ...stats },
        { country: "JP", ...stats, estimated: 40 },
      ]}
      onSelect={onSelect}
    />,
  );
  const rows = screen.getAllByRole("listitem");
  expect(rows[0]?.textContent).toContain("US");
  fireEvent.click(rows[1]!);
  expect(onSelect).toHaveBeenCalledWith("JP");
});
