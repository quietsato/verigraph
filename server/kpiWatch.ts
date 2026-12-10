import type { KpiChange, KpiDay, KpiReport } from '../src/sse/protocol.ts';
import type { DraftStore, Line } from './answerDrafter.ts';
import { computeKpis } from './kpis.ts';
import { userActive } from './loopInspector.ts';
import type { WorkspaceRegistry } from './workspaceRegistry.ts';

/**
 * Compares, every 12 hours the user was around, the last whole day's KPIs that
 * the loop inspector does not look at with the seven days before it, and
 * records what moved. Plain code over the records: it costs no tokens.
 */

const HOUR_MS = 60 * 60 * 1000;
const INTERVAL_HOURS = 12;
/** A share needs this many cases on both sides of the comparison. */
const MIN_CASES = 5;
/** A share that moved this much, 0 to 1, is flagged. */
const RATE_MOVE = 0.2;
/** One call to claude that used more tokens than this is flagged. */
const LARGE_CALL = 100_000;
/** A count present on this many of the seven days is one the user usually has. */
const USUAL_DAYS = 5;

/** What moved: the last whole day of `report.daily`, against the seven days before it, and the calls since `since`. */
export function findChanges(report: KpiReport, lines: readonly Line[], projectId: string, since: string): KpiChange[] {
  const days = report.daily.slice(-9, -1);
  const day = days.at(-1);
  const before = days.slice(0, -1);
  const out: KpiChange[] = [];
  if (!day || before.length < 7) return out;
  const rates = [
    ['since-viewed', (d: KpiDay) => d.sinceViewedRate, (d: KpiDay) => d.sinceUpdated],
    ['one-click', (d: KpiDay) => d.oneClickRate, (d: KpiDay) => d.created],
  ] as const;
  for (const [metric, rate, cases] of rates) {
    const n = before.reduce((s, d) => s + cases(d), 0);
    if (cases(day) < MIN_CASES || n < MIN_CASES) continue;
    const was = before.reduce((s, d) => s + (rate(d) ?? 0) * cases(d), 0) / n;
    const now = rate(day) ?? 0;
    if (Math.abs(now - was) >= RATE_MOVE) out.push({ key: `${metric}:${day.day}`, metric, rule: 'rate', before: was, after: now });
  }
  const tokens = before.reduce((s, d) => s + d.tokens, 0) / before.length;
  if (tokens > 0 && day.tokens > 2 * tokens) out.push({ key: `tokens:${day.day}`, metric: 'tokens', rule: 'tokens', before: tokens, after: day.tokens });
  const counts: [string, (d: KpiDay) => number][] = [['answered', (d) => d.answered], ...Object.keys(day.uiUse).map((v) => [`ui:${v}`, (d: KpiDay) => d.uiUse[v as keyof KpiDay['uiUse']]] as [string, (d: KpiDay) => number])];
  // A day the user did nothing at all is a day off, not a count that stopped.
  const around = (d: KpiDay) => d.answered + d.sinceUpdated + Object.values(d.uiUse).reduce((s, n) => s + n, 0) > 0;
  for (const [metric, count] of counts) {
    if (around(day) && count(day) === 0 && before.filter((d) => count(d) > 0).length >= USUAL_DAYS) out.push({ key: `${metric}:${day.day}`, metric, rule: 'stopped', before: before.reduce((s, d) => s + count(d), 0) / before.length, after: 0 });
  }
  for (const line of lines) {
    if (line.type === 'usage' && line.projectId === projectId && line.at > since && line.tokens > LARGE_CALL) {
      out.push({ key: `call:${line.by}:${line.at}`, metric: line.by, rule: 'call', before: LARGE_CALL, after: line.tokens });
    }
  }
  return out;
}

export interface KpiWatch {
  /** Records what moved in the project, at most every 12 hours and only when the user did something since the last run. */
  watch: (projectId: string) => void;
}

export function createKpiWatch({ registry, store, now = () => new Date().toISOString() }: { registry: WorkspaceRegistry; store: DraftStore; now?: () => string }): KpiWatch {
  return {
    watch: (projectId) => {
      const at = now();
      const lines = store.read();
      const runs = lines.filter((l) => l.type === 'kpi-watch' && l.projectId === projectId);
      const last = runs.at(-1)?.at;
      if (last && Date.parse(at) - Date.parse(last) < INTERVAL_HOURS * HOUR_MS) return;
      if (!userActive(registry, lines, projectId, last)) return;
      const seen = new Set(runs.flatMap((l) => (l.type === 'kpi-watch' ? l.changes.map((c) => c.key) : [])));
      // Two days back rather than from the last run: a call's line is stamped when it started, so it can land after a run that it predates. `seen` keeps it from being recorded twice.
      const since = new Date(Date.parse(at) - 48 * HOUR_MS).toISOString();
      const changes = findChanges(computeKpis(registry, lines, projectId, new Date(at), 9), lines, projectId, since).filter((c) => !seen.has(c.key));
      store.append({ type: 'kpi-watch', projectId, at, changes });
    },
  };
}
