import { afterEach, describe, expect, it, vi } from "vitest";
import { mcpAvailabilityFromStatus, probeMCPEndpoint } from "./mcp";

afterEach(() => vi.unstubAllGlobals());

describe("MCP availability", () => {
  it("reads an unauthenticated refusal as enabled and a missing route as disabled", () => {
    expect(mcpAvailabilityFromStatus(401)).toBe("enabled");
    expect(mcpAvailabilityFromStatus(404)).toBe("disabled");
    expect(mcpAvailabilityFromStatus(405)).toBe("disabled");
  });

  it("does not guess when the endpoint answers anything else", () => {
    expect(mcpAvailabilityFromStatus(200)).toBe("unknown");
    expect(mcpAvailabilityFromStatus(502)).toBe("unknown");
  });

  it("probes without credentials and survives a network failure", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(probeMCPEndpoint()).resolves.toBe("enabled");
    expect(fetchMock).toHaveBeenCalledWith(
      "/mcp",
      expect.objectContaining({ method: "POST", credentials: "omit" }),
    );

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(probeMCPEndpoint()).resolves.toBe("unknown");
  });
});
