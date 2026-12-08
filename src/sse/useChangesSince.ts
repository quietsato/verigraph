import { useCallback, useMemo, useState } from 'react';
import type { GraphEvent } from '../domain/events.ts';
import type { HypothesisGraph } from '../domain/types.ts';
import { changesSince, type SinceChange } from '../graph/changesSince.ts';

const seenKey = (key: string) => `verigraph:since-seen:${key}`;

const NONE: ReadonlyMap<string, SinceChange> = new Map();

/** When the reader last marked `key` as seen; the first visit counts as seen now. */
function loadSeen(key: string): number {
  const stored = Number(localStorage.getItem(seenKey(key)));
  if (Number.isFinite(stored) && stored > 0) return stored;
  const now = Date.now();
  localStorage.setItem(seenKey(key), String(now));
  return now;
}

/**
 * The nodes of `graph` that changed since the reader last marked the
 * investigation `key` as seen. `events` is its log, oldest first.
 */
export function useChangesSince(key: string | null, events: readonly GraphEvent[] | null, graph: HypothesisGraph) {
  const [seenBump, setSeenBump] = useState(0);

  const changes = useMemo(() => {
    if (!key || !events) return NONE;
    return changesSince(events, loadSeen(key), graph);
    // `seenBump` re-reads the stored time after "mark as seen".
  }, [key, events, graph, seenBump]);

  const markSeen = useCallback(() => {
    if (!key) return;
    localStorage.setItem(seenKey(key), String(Date.now()));
    setSeenBump((n) => n + 1);
  }, [key]);

  return { changes, markSeen };
}
