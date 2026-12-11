import { isArchived, type ActorMeta } from '../src/domain/workspace.ts';
import type { KpiChange, KpiDay, KpiReport } from '../src/sse/protocol.ts';
import { existsSync } from 'node:fs';
import type { DraftStore, KpiWatchLine, Line } from './answerDrafter.ts';
import { repositoryOf, type LaunchAgent } from './herdrLaunch.ts';
import { runOperation } from './graphOperations.ts';
import { localeOf } from './inspectionText.ts';
import { computeKpis } from './kpis.ts';
import { contextOf } from './loopInspection.ts';
import { userActive } from './loopInspector.ts';
import type { Locale } from './modelRouter.ts';
import { collectHumanInput } from './presetExtractor.ts';
import type { WorkspaceRegistry } from './workspaceRegistry.ts';

/**
 * Compares, every 12 hours the user was around, the last whole day's KPIs that
 * the loop inspector does not look at with the seven days before it, and
 * records what moved. Plain code over the records: it costs no tokens. When
 * the project names an investigation for it, what moved goes there as a memo,
 * and the memo is what brings that investigation's agent in; or, with a herdr
 * server to start agents on, a new investigation and an agent for it.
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
/** Hours the graph streams must have been connected, on the day and over the week before, before the first snapshot stops dominating their bytes per hour. */
const MIN_STREAM_HOURS = 3;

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
  const hours = before.reduce((s, d) => s + d.streamHours, 0);
  // Per connected hour, so a day with the app open longer is not a heavier stream. More agent writes still raise it, as more drafts raise the tokens.
  const perHour = before.reduce((s, d) => s + d.streamBytes, 0) / hours;
  if (hours >= MIN_STREAM_HOURS && before.filter((d) => d.streamHours > 0).length >= USUAL_DAYS && day.streamHours >= MIN_STREAM_HOURS && day.streamBytes / day.streamHours > 2 * perHour) out.push({ key: `stream-bytes-per-hour:${day.day}`, metric: 'stream-bytes-per-hour', rule: 'traffic', before: perHour, after: day.streamBytes / day.streamHours });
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

export const KPI_WATCH_ACTOR: ActorMeta = Object.freeze({ sessionId: 'kpi-watch', label: 'kpi-watch' });

const MEMO_TEXT = {
  en: { head: 'The KPI watch saw these KPIs move.', table: '| KPI | Rule | Before | After |', ask: 'For each one, find the cause and record it as evidence. Add a next action for what should change, and ask the user with verigraph_request_human where a decision is theirs.' },
  ja: { head: 'KPI の監視が、次の指標の変化を見つけました。', table: '| 指標 | 規則 | 前 | 後 |', ask: '変化ごとに原因を調べて evidence に記録してください。直すべきことは next action にし、ユーザーが決めることは verigraph_request_human で尋ねてください。' },
} satisfies Record<Locale, { head: string; table: string; ask: string }>;

const shown = (c: KpiChange, n: number) => (c.rule === 'rate' ? `${Math.round(n * 100)}%` : c.rule === 'traffic' ? `${(n / 1024).toFixed(1)} KB/h` : Math.round(n).toLocaleString('en'));

export function memoText(changes: readonly KpiChange[], locale: Locale): string {
  const t = MEMO_TEXT[locale];
  return [t.head, '', t.table, '| --- | --- | ---: | ---: |', ...changes.map((c) => `| ${c.metric} | ${c.rule} | ${shown(c, c.before)} | ${shown(c, c.after)} |`), '', t.ask].join('\n');
}

/** The language of what the user writes in the project, for text the server writes there. */
function projectLocale(registry: WorkspaceRegistry, projectId: string, ids: readonly string[]): Locale {
  return localeOf(ids.flatMap((id) => collectHumanInput(id, registry.readHistory(projectId, id), undefined).map((i) => i.text)));
}

const TITLE = { en: 'KPI watch: what moved', ja: 'KPI の監視: 指標の変化' } satisfies Record<Locale, string>;

export type Opened = NonNullable<KpiWatchLine['opened']>;

/**
 * Where the changes go: a memo in the project's chosen investigation, whose
 * assignee the memo wakes. With an agent to start, a new investigation is
 * opened for them instead once the last one is no longer active. `start` is
 * the investigation an agent should be started in: the new one, or the last
 * one when no agent is in charge of it because its start failed.
 */
function leaveMemo(registry: WorkspaceRegistry, projectId: string, changes: readonly KpiChange[]): { memo?: { investigationId: string; id: string }; start?: string } {
  const project = registry.getProject(projectId);
  if (!project) return {};
  const current = project.kpiWatchInvestigation ? registry.getInvestigation(projectId, project.kpiWatchInvestigation) : undefined;
  const usable = current && (project.kpiWatchLaunch ? current.meta.status === 'active' : !isArchived(project, current.meta));
  let runtime = usable ? current : undefined;
  let opened: string | undefined;
  if (!runtime && project.kpiWatchLaunch && !project.archived) {
    const locale = projectLocale(registry, projectId, registry.listInvestigations(projectId).map((inv) => inv.id));
    runtime = registry.createInvestigation(projectId, { title: TITLE[locale], actor: KPI_WATCH_ACTOR });
    opened = runtime.meta.id;
    registry.updateProject(projectId, { kpiWatchInvestigation: opened });
  }
  if (!runtime) return {};
  const investigationId = runtime.meta.id;
  const locale = projectLocale(registry, projectId, [investigationId, ...(opened && current ? [current.meta.id] : [])]);
  const { memo } = runOperation({ ...contextOf(registry, runtime), actor: KPI_WATCH_ACTOR }, 'verigraph_add_memo', { text: memoText(changes, locale) }) as { memo: { id: string } };
  const start = project.kpiWatchLaunch && (opened || !runtime.meta.assignee) ? investigationId : undefined;
  return { memo: { investigationId, id: memo.id }, ...(start ? { start } : {}) };
}

/** Starts an agent in charge of `investigationId` on the project's herdr server, as the launch form would; why not, when it could not. */
async function startAgent(registry: WorkspaceRegistry, launchAgent: LaunchAgent, projectId: string, investigationId: string, target: string): Promise<Opened['reason']> {
  if (!registry.getHerdrSettings().send.includes(target)) return 'not-allowed';
  const saved = registry.getLaunchDir(projectId);
  const recent = registry.recentCwd(projectId);
  const cwd = (saved && existsSync(saved) ? saved : undefined) ?? (recent ? await repositoryOf(recent) : undefined);
  if (!cwd) return 'no-repository';
  const launched = await launchAgent({ projectId, investigationId, target, cwd, worktree: true, takenNames: registry.herdrAgentNames(target) });
  if (launched.conversationId) registry.assignLaunched(projectId, investigationId, launched.conversationId);
  else registry.assignOnPane(projectId, investigationId, target, launched.paneId);
  // Waiting at a prompt nobody is there to answer, so it is not taken as working.
  return launched.blocked ? 'blocked' : undefined;
}

export interface KpiWatch {
  /** Records what moved in the project, at most every 12 hours and only when the user did something since the last run. */
  watch: (projectId: string) => Promise<void>;
}

export function createKpiWatch({ registry, store, launchAgent, now = () => new Date().toISOString() }: { registry: WorkspaceRegistry; store: DraftStore; launchAgent?: LaunchAgent; now?: () => string }): KpiWatch {
  return {
    watch: async (projectId) => {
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
      let left: ReturnType<typeof leaveMemo> = {};
      let opened: Opened | undefined;
      try {
        left = changes.length > 0 ? leaveMemo(registry, projectId, changes) : {};
        if (left.start) {
          const target = registry.getProject(projectId)!.kpiWatchLaunch!;
          opened = { investigationId: left.start, launched: false };
          const reason = launchAgent ? await startAgent(registry, launchAgent, projectId, left.start, target) : 'not-allowed';
          opened = { investigationId: left.start, launched: !reason, ...(reason ? { reason } : {}) };
        }
      } catch (error) {
        if (opened) opened = { ...opened, reason: 'failed' };
        // The run is still recorded, so a memo that cannot be written does not retry every tick.
        console.warn(`[kpi-watch] could not hand over the changes for ${projectId}: ${error instanceof Error ? error.message : String(error)}`);
      }
      store.append({ type: 'kpi-watch', projectId, at, changes, ...(left.memo ? { memo: left.memo } : {}), ...(opened ? { opened } : {}) });
    },
  };
}
