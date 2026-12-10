import { closedByAgent, listRequestHistory, type RequestRecord } from '../src/domain/requestHistory.ts';
import { isHumanActor } from '../src/domain/workspace.ts';
import type { AnswerDayLine, RequestResultLine } from './answerDrafter.ts';
import type { WorkspaceRegistry } from './workspaceRegistry.ts';

/**
 * Whether the user answers what agents ask, read from the event logs: each
 * question that was the user's to answer is one line, as if it had been
 * recorded with the other KPI lines, so the same counting applies to it.
 */

/** A question answered by the user within this long counts as answered in time. */
const IN_TIME_MS = 24 * 60 * 60 * 1000;

/**
 * How one question an agent asked turned out for the user, or nothing when it
 * was never theirs to answer: another agent answered in their place, the
 * agent took it back or asked again within the day, or the day is not over.
 */
export function answerOutcome(record: RequestRecord, now: number): { used: boolean; minutes?: number } | undefined {
  if (record.turn !== 'human') return undefined;
  const asked = Date.parse(record.requestedAt);
  const response = record.response;
  // A draft has not been sent, so it is no answer yet.
  if (response && !response.draft && !response.proxy && isHumanActor(response.respondedBy)) {
    const ms = Date.parse(response.respondedAt) - asked;
    return { used: ms <= IN_TIME_MS, minutes: Math.max(0, Math.round(ms / 60_000)) };
  }
  // Answered by proxy and left that way: the user was not the one asked in the end.
  if (response?.proxy) return undefined;
  const ended = record.endedAt === undefined ? undefined : Date.parse(record.endedAt);
  if (ended !== undefined && ended - asked < IN_TIME_MS) return undefined;
  return now - asked >= IN_TIME_MS ? { used: false } : undefined;
}

/** One line per question the user was asked and per request an agent closed in a project, dated when asked and when closed. */
export function eventLogLines(registry: WorkspaceRegistry, projectId: string, now: string): (AnswerDayLine | RequestResultLine)[] {
  const at = Date.parse(now);
  return registry.listInvestigations(projectId).flatMap((inv) =>
    listRequestHistory(registry.readHistory(projectId, inv.id)).flatMap((record): (AnswerDayLine | RequestResultLine)[] => {
      if (closedByAgent(record)) return [{ type: 'request-result', projectId, investigationId: inv.id, at: record.endedAt!, ask: record.ask, used: record.result !== undefined }];
      const outcome = answerOutcome(record, at);
      return outcome ? [{ type: 'answer-day', projectId, investigationId: inv.id, at: record.requestedAt, ask: record.ask, ...outcome }] : [];
    }),
  );
}
