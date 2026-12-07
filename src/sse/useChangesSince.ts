import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GraphEvent } from '../domain/events.ts';
import type { HypothesisGraph } from '../domain/types.ts';
import { burstBaseline, changesSince, SINCE_MODES, WINDOW_MS, type SinceChange, type SinceMode } from '../graph/changesSince.ts';

const MODE_KEY = 'verigraph:since-mode';
const seenKey = (key: string) => `verigraph:since-seen:${key}`;

const NONE: ReadonlyMap<string, SinceChange> = new Map();

function loadMode(): SinceMode {
  const raw = localStorage.getItem(MODE_KEY);
  return SINCE_MODES.includes(raw as SinceMode) ? (raw as SinceMode) : 'seen';
}

/** When the reader last marked `key` as seen; the first visit counts as seen now. */
function loadSeen(key: string): number {
  const stored = Number(localStorage.getItem(seenKey(key)));
  if (Number.isFinite(stored) && stored > 0) return stored;
  const now = Date.now();
  localStorage.setItem(seenKey(key), String(now));
  return now;
}

/**
 * Spike: the nodes of `graph` that changed since the baseline of the chosen
 * mode. `key` names the investigation; `events` is its log, oldest first.
 */
export function useChangesSince(key: string | null, events: readonly GraphEvent[] | null, graph: HypothesisGraph) {
  const [mode, setModeState] = useState<SinceMode>(loadMode);
  const [seenBump, setSeenBump] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  // The window slides with the clock, not with writes.
  useEffect(() => {
    if (mode !== 'window') return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [mode]);

  const changes = useMemo(() => {
    if (!key || !events) return NONE;
    const baseline = mode === 'seen' ? loadSeen(key) : mode === 'burst' ? burstBaseline(events) : now - WINDOW_MS;
    return changesSince(events, baseline, graph);
    // `seenBump` re-reads the stored time after "mark as seen".
  }, [key, events, graph, mode, now, seenBump]);

  const setMode = useCallback((next: SinceMode) => {
    localStorage.setItem(MODE_KEY, next);
    setModeState(next);
  }, []);

  const markSeen = useCallback(() => {
    if (!key) return;
    localStorage.setItem(seenKey(key), String(Date.now()));
    setSeenBump((n) => n + 1);
  }, [key]);

  return { mode, setMode, changes, markSeen };
}
