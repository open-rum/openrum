// @vitest-environment jsdom
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useReport } from "./data";
import { newReport } from "./eventReport";
import { ReportQueryError } from "./ReportQueryError";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Report({ initial }: { initial: number }) {
  const [days, setDays] = useState(initial);
  const result = useReport("test", Date.UTC(2026, 11, 14), {
    ...newReport("custom", "purchase"),
    fields: [{ id: "country" }, { id: "device" }, { id: "count" }],
    rank: "country",
    days,
  });
  if (result.error)
    return (
      <ReportQueryError
        error={result.error}
        retry={() => void result.refetch()}
        days={days}
        shorten={(preset) => setDays(preset === "24h" ? 1 : 1 / 24)}
      />
    );
  return result.data ? <output>{result.data.total.count}</output> : null;
}

it.each([
  ["QUERY_BUSY", 429, 7, 168],
  ["QUERY_TOO_EXPENSIVE", 422, 7, 24],
  ["QUERY_TOO_EXPENSIVE", 422, 1, 1],
  ["QUERY_TOO_EXPENSIVE", 422, 1 / 48, 0.5],
  ["QUERY_UNAVAILABLE", 503, 7, 168],
] as const)("recovers from %s for %s with %s days selected", async (code, status, days, hours) => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ error: { code, message: "internal error detail" } }, { status }),
    )
    .mockResolvedValueOnce(
      Response.json({
        points: [{ key: ["total"], values: { count: 42 } }],
        seconds: 3600,
        raw: true,
      }),
    );
  vi.stubGlobal("fetch", request);
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <Report initial={days} />
    </QueryClientProvider>,
  );
  const action = await screen.findByRole("button");
  expect(request).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).not.toContain("internal error detail");
  fireEvent.click(action);
  await screen.findByText("42");
  expect(request).toHaveBeenCalledTimes(2);
  const [[initialURL, first], [nextURL, next]] = request.mock.calls;
  const range = new URL(nextURL, "http://localhost").searchParams;
  expect(Date.parse(range.get("to")!) - Date.parse(range.get("from")!)).toBe(hours * 3600000);
  expect(next.body).toBe(first.body);
  if (days * 24 === hours) expect(nextURL).toBe(initialURL);
  client.clear();
});
