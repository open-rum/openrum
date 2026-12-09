import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { RequestNotSentError } from "@/lib/auth/session";
import { requestJSON } from "./client";

afterEach(() => vi.unstubAllGlobals());

describe("a request the browser never sends", () => {
  it("names the request without its query when a blocker or the network refuses it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const failure = await requestJSON(z.unknown(), "/api/v1/projects/p/behavior/events?q=secret")
      .then(() => undefined)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RequestNotSentError);
    expect(failure).toMatchObject({
      method: "GET",
      path: "/api/v1/projects/p/behavior/events",
      message: "Failed to fetch",
    });
  });

  it("keeps a cancellation as the abort it is", async () => {
    const controller = new AbortController();
    controller.abort();
    const abort = new DOMException("aborted", "AbortError");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw abort;
      }),
    );

    await expect(requestJSON(z.unknown(), "/api/v1/x", { signal: controller.signal })).rejects.toBe(
      abort,
    );
  });
});
