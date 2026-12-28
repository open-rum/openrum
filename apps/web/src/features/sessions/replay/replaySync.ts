export interface TimestampedEvent {
  eventId: string;
  timestamp: string;
}

/**
 * Computes a clamped playback offset (ms) inside a replay recording for a
 * timeline event timestamp. An optional pre-roll (e.g. 3000ms) rewinds slightly
 * before an error so operators see the triggering user action.
 */
export function computeSeekOffsetMs(
  eventTimestampIso: string,
  replayStartMs: number,
  replayDurationMs: number,
  preRollMs = 0,
): number {
  const eventMs = Date.parse(eventTimestampIso);
  if (!Number.isFinite(eventMs) || !Number.isFinite(replayStartMs) || replayDurationMs <= 0) {
    return 0;
  }
  const rawOffset = eventMs - replayStartMs - Math.max(0, preRollMs);
  return Math.max(0, Math.min(replayDurationMs, Math.round(rawOffset)));
}

/**
 * Finds the latest timeline event whose timestamp is at or before the current
 * replay playback position. Returns undefined when playback is before the first
 * event or the list is empty.
 */
export function findNearestTimelineEventId(
  events: readonly TimestampedEvent[],
  currentReplayEpochMs: number,
): string | undefined {
  if (!events.length || !Number.isFinite(currentReplayEpochMs)) return undefined;
  let matched: string | undefined;
  let matchedTs = -Infinity;
  for (const event of events) {
    const ts = Date.parse(event.timestamp);
    if (!Number.isFinite(ts)) continue;
    if (ts <= currentReplayEpochMs && ts >= matchedTs) {
      matchedTs = ts;
      matched = event.eventId;
    }
  }
  return matched;
}

export function formatReplayTime(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function parseSelectorLines(input: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const line of input.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}
