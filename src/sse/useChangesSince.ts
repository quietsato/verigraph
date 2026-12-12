import { useCallback, useMemo, useState } from 'react';
import type { GraphEvent } from '../domain/events.ts';
import type { HypothesisGraph } from '../domain/types.ts';
import { changesSince, type SinceChange } from '../graph/changesSince.ts';
import { postJson } from './http.ts';
import { SINCE_REVIEW_API_PATH, type SinceReviewRequest } from './protocol.ts';

const seenKey = (key: string) => `verigraph:since-seen:${key}`;
const viewedKey = (key: string) => `verigraph:since-viewed:${key}`;
const listKey = (key: string) => `verigraph:since-list:${key}`;

const NONE: ReadonlyMap<string, SinceChange> = new Map();

/** When the reader last marked `key` as seen; the first visit counts as seen now. */
function loadSeen(key: string): number {
  const stored = Number(localStorage.getItem(seenKey(key)));
  if (Number.isFinite(stored) && stored > 0) return stored;
  const now = Date.now();
  localStorage.setItem(seenKey(key), String(now));
  return now;
}

/** Ids of the nodes whose changes the reader opened since they last marked `key` as seen. Kept across reloads. */
function loadViewed(key: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(viewedKey(key)) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The nodes of `graph` that changed since the reader last marked the
 * investigation `key` (`project/investigation`) as seen. `events` is its log,
 * oldest first. Marking as seen reports how many of the changed nodes the
 * reader had opened, for the "changes checked" KPI.
 */
export function useChangesSince(key: string | null, events: readonly GraphEvent[] | null, graph: HypothesisGraph) {
  const [seenBump, setSeenBump] = useState(0);

  const changes = useMemo(() => {
    if (!key) return NONE;
    // The debounced history request may finish after the first live updates.
    // Anchor a new visit when the reader opens the investigation.
    const baseline = loadSeen(key);
    return events ? changesSince(events, baseline, graph) : NONE;
    // `seenBump` re-reads the stored time after "mark as seen".
  }, [key, events, graph, seenBump]);

  /** The reader opened the changes of node `id`. */
  const markViewed = useCallback(
    (id: string) => {
      if (!key) return;
      const viewed = loadViewed(key);
      if (!viewed.includes(id)) localStorage.setItem(viewedKey(key), JSON.stringify([...viewed, id]));
    },
    [key],
  );

  /** The reader opened the list of every change. Kept across reloads, as the opened nodes are. */
  const markListOpened = useCallback(() => {
    if (key) localStorage.setItem(listKey(key), '1');
  }, [key]);

  const markSeen = useCallback(() => {
    if (!key) return;
    const updated = [...changes].filter(([, change]) => change.kind === 'updated').map(([id]) => id);
    if (updated.length > 0) {
      const viewed = new Set(loadViewed(key));
      const slash = key.indexOf('/');
      const review: SinceReviewRequest = {
        projectId: key.slice(0, slash),
        investigationId: key.slice(slash + 1),
        updated: updated.length,
        viewed: updated.filter((id) => viewed.has(id)).length,
        ...(localStorage.getItem(listKey(key)) ? { list: true } : {}),
      };
      // A KPI record only: marking as seen must work on a server that keeps none.
      postJson(SINCE_REVIEW_API_PATH, review).catch(() => {});
    }
    localStorage.removeItem(viewedKey(key));
    localStorage.removeItem(listKey(key));
    localStorage.setItem(seenKey(key), String(Date.now()));
    setSeenBump((n) => n + 1);
  }, [key, changes]);

  return { changes, markSeen, markViewed, markListOpened };
}
