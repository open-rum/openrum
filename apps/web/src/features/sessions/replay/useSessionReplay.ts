import { useQuery } from "@tanstack/react-query";
import { getSessionReplay } from "@/lib/api/replays";

export function useSessionReplay(projectId?: string, sessionId?: string, enabled = true) {
  return useQuery({
    queryKey: ["session-replay", projectId, sessionId],
    queryFn: ({ signal }) => getSessionReplay(projectId!, sessionId!, signal),
    enabled: Boolean(enabled && projectId && sessionId),
    staleTime: 60_000,
  });
}
