import { devMockMode } from "@/demo/mode";
import { queryOptions } from "@tanstack/react-query";

export type MCPAvailability = "enabled" | "disabled" | "unknown" | "preview";

/**
 * Reads whether this instance serves its MCP endpoint from the status of a request
 * without a token: the endpoint exists only when MCP is on, and then refuses such a
 * request with 401. A missing route answers 404 or 405.
 */
export function mcpAvailabilityFromStatus(status: number): MCPAvailability {
  if (status === 401) return "enabled";
  if (status === 404 || status === 405) return "disabled";
  return "unknown";
}

export async function probeMCPEndpoint(signal?: AbortSignal): Promise<MCPAvailability> {
  try {
    // No credentials: the endpoint accepts personal access tokens only.
    if (import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode))
      return "preview";
    const response = await fetch("/mcp", { method: "POST", credentials: "omit", signal });
    return mcpAvailabilityFromStatus(response.status);
  } catch (error) {
    if (signal?.aborted) throw error;
    return "unknown";
  }
}

export function mcpAvailabilityQueryOptions() {
  return queryOptions({
    queryKey: ["mcp", "availability"],
    queryFn: ({ signal }) => probeMCPEndpoint(signal),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
}
