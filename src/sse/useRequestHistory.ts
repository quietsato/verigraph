import { useEffect, useMemo, useState } from 'react';
import type { GraphEvent } from '../domain/events.ts';
import { listRequestHistory, type RequestRecord } from '../domain/requestHistory.ts';
import { requestJson } from './http.ts';
import { workspacePaths, type HistoryResponse } from './protocol.ts';

/** Quiet time after the last event before the log is fetched again, so a burst of writes costs one fetch. */
const REFETCH_DELAY_MS = 500;

/**
 * Requests and answers of the investigation, including the ones already
 * resolved, rebuilt from the server's event log. Refetched after the stream
 * moves (`lastSeq`), so it follows the live graph. Null until the first load
 * succeeds.
 */
export function useRequestHistory(
  target: { projectId: string; investigationId: string } | null,
  lastSeq: number,
): readonly RequestRecord[] | null {
  const events = useHistoryEvents(target, lastSeq);
  return useMemo(() => (events ? listRequestHistory(events) : null), [events]);
}

/** The investigation's event log, oldest first, refetched after the stream moves. Null until the first load succeeds. */
export function useHistoryEvents(
  target: { projectId: string; investigationId: string } | null,
  lastSeq: number,
): readonly GraphEvent[] | null {
  return useHistoryState(target, lastSeq).history;
}

export function useHistoryState(
  target: { projectId: string; investigationId: string } | null,
  lastSeq: number,
) {
  const [events, setEvents] = useState<{ key: string; events: readonly GraphEvent[] | null } | null>(null);
  const key = target ? `${target.projectId}/${target.investigationId}` : null;

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    // ponytail: refetches the whole log after each burst; fetch only `after=<seq>` if logs grow to MBs per investigation.
    const timer = setTimeout(() => {
      requestJson<HistoryResponse>(workspacePaths.history(target.projectId, target.investigationId))
        .then((body) => {
          if (!cancelled) setEvents({ key: `${target.projectId}/${target.investigationId}`, events: body.events });
        })
        // A failed refetch keeps the last log, so one dropped request does not blank the history views.
        .catch(() => {
          if (!cancelled && key) setEvents(prev => prev?.key === key ? prev : { key, events: null });
        });
    }, REFETCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `target` is rebuilt by callers; its ids, folded into `key`, are what matter.
  }, [key, lastSeq]);

  return {
    history: events?.key === key ? events.events : null,
    loadingHistory: !!target && events?.key !== key,
  };
}
