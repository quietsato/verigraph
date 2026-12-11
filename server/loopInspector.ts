import type { GraphNode } from '../src/domain/types.ts';
import type { InvariantsMode } from './graphInvariants.ts';
import { INSPECT_METRICS, type InspectMetric, type InspectTrigger } from '../src/sse/protocol.ts';
import type { DraftStore, Line } from './answerDrafter.ts';
import { errorMessage } from './errorMessage.ts';
import { METRIC_SUBJECTS, collectScenes, sinceUsed, openInspectionInvestigation, revealInspection, runInspection } from './loopInspection.ts';
import { eventLogLines } from './answerMetric.ts';
import { localeOf } from './inspectionText.ts';
import { collectHumanInput, type RunClaude } from './presetExtractor.ts';
import type { WorkspaceRegistry } from './workspaceRegistry.ts';

/**
 * Counts, every hour the user was around, whether a feature is due for an
 * inspection: a change that declared when to look at it, or a metric whose
 * feature had chances to be used and was not, or is used less than before.
 * Counting is plain code over the records, so a quiet hour costs nothing.
 * Only what became due is handed to claude, see `loopInspection.ts`.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** A metric is compared over this many days against the same span before it. */
const WINDOW_DAYS = 7;
/** Fewer chances than this say nothing about a metric. */
const MIN_OPPORTUNITIES = 5;
/** The same trigger is not recorded, or inspected, again within this many days. */
const REPEAT_DAYS = 7;
/** An inspection that failed is tried again after this many days. */
const RETRY_DAYS = 1;

export interface Counts {
  /** Times the feature could have been used. */
  opportunities: number;
  /** Times it was. */
  uses: number;
}

/** Counts one line toward a metric, or not at all. */
const COUNTERS: Record<InspectMetric, (line: Line) => Counts | undefined> = {
  // One "mark as seen" with changed nodes is a chance to read what changed.
  'since-review': (line) => (line.type === 'since' ? { opportunities: 1, uses: sinceUsed(line) ? 1 : 0 } : undefined),
  // One answer compared with its draft is a chance for the draft to be right.
  'draft-match': (line) => (line.type === 'match' ? { opportunities: 1, uses: line.match ? 1 : 0 } : undefined),
  // Opening the form from the overview is a chance to start an investigation; creating one uses it.
  'new-investigation': (line) =>
    line.type === 'ui' && line.variant === 'new-investigation'
      ? { opportunities: line.action === 'open' ? 1 : 0, uses: line.action === 'use' ? 1 : 0 }
      : undefined,
  // Opening the Markdown export menu is a chance to share an investigation; copying or downloading uses it.
  'markdown-export': (line) =>
    line.type === 'ui' && line.variant === 'markdown-export'
      ? { opportunities: line.action === 'open' ? 1 : 0, uses: line.action === 'use' ? 1 : 0 }
      : undefined,
  // One question the user was asked is a chance to answer it; answering within a day uses it.
  'answer-day': (line) => (line.type === 'answer-day' ? { opportunities: 1, uses: line.used ? 1 : 0 } : undefined),
  // One request an agent closed is a chance to say where its result is; leaving a result uses it.
  'request-result': (line) => (line.type === 'request-result' ? { opportunities: 1, uses: line.used ? 1 : 0 } : undefined),
};

/** A metric's counts over the lines of one project written in `[from, to)`. */
export function countMetric(metric: InspectMetric, lines: readonly Line[], projectId: string, from: string, to: string): Counts {
  const out = { opportunities: 0, uses: 0 };
  for (const line of lines) {
    if (line.projectId !== projectId || line.at < from || line.at >= to) continue;
    const c = COUNTERS[metric](line);
    if (!c) continue;
    out.opportunities += c.opportunities;
    out.uses += c.uses;
  }
  return out;
}

export interface Declaration {
  investigationId: string;
  nodeId: string;
  metric: InspectMetric;
  /** Inspect once the metric had this many chances since the declaration... */
  opportunities: number;
  /** ...or on this day, `YYYY-MM-DD`, whichever comes first. */
  deadline: string;
  /** When the declaring node was created; chances before it do not count. */
  since: string;
  /** The declaring node's title and detail: what the change is for, in its author's words from before it was judged. */
  subject: string;
}

/** `inspect: <metric> <opportunities> <YYYY-MM-DD>` on a line of its own. */
const DECLARATION = /^inspect:[ \t]+(\S+)[ \t]+(\d+)[ \t]+(\d{4}-\d{2}-\d{2})[ \t]*$/m;

/** The inspection an open hypothesis declares in its detail, if any. */
export function parseDeclaration(investigationId: string, node: GraphNode): Declaration | undefined {
  if (node.kind !== 'hypothesis' || (node.status !== 'pending' && node.status !== 'investigating')) return undefined;
  const m = DECLARATION.exec(node.detail ?? '');
  if (!m || !(INSPECT_METRICS as readonly string[]).includes(m[1]!)) return undefined;
  return { investigationId, nodeId: node.id, metric: m[1] as InspectMetric, opportunities: Number(m[2]), deadline: m[3]!, since: node.createdAt, subject: `${node.title}\n\n${node.detail}` };
}

/** What is due at `now`: declared inspections first, then the metrics nobody declared anything about. */
export function evaluate(lines: readonly Line[], declarations: readonly Declaration[], projectId: string, now: string): InspectTrigger[] {
  const out: InspectTrigger[] = [];
  for (const d of declarations) {
    const counts = countMetric(d.metric, lines, projectId, d.since, now);
    const reason = counts.opportunities >= d.opportunities ? 'due-count' : now.slice(0, 10) >= d.deadline ? 'due-date' : undefined;
    if (reason) out.push({ key: `${d.investigationId}/${d.nodeId}`, metric: d.metric, reason, ...counts, target: `${projectId}/${d.investigationId}/${d.nodeId}` });
  }
  const declared = new Set(declarations.map((d) => d.metric));
  const at = Date.parse(now);
  const from = new Date(at - WINDOW_DAYS * DAY_MS).toISOString();
  const before = new Date(at - 2 * WINDOW_DAYS * DAY_MS).toISOString();
  for (const metric of INSPECT_METRICS) {
    // A declared change is inspected on its own terms, not on the metric's.
    if (declared.has(metric)) continue;
    const recent = countMetric(metric, lines, projectId, from, now);
    if (recent.opportunities < MIN_OPPORTUNITIES) continue;
    const earlier = countMetric(metric, lines, projectId, before, from);
    if (recent.uses === 0) out.push({ key: `${metric}:unused`, metric, reason: 'unused', ...recent });
    else if (earlier.opportunities >= MIN_OPPORTUNITIES && recent.uses / recent.opportunities < earlier.uses / earlier.opportunities) {
      out.push({ key: `${metric}:declined`, metric, reason: 'declined', ...recent });
    }
  }
  return out;
}

/** Whether the user answered, wrote a memo or marked changes as seen in the project after `last`, or ever when it is absent. */
export function userActive(registry: WorkspaceRegistry, lines: readonly Line[], projectId: string, last: string | undefined): boolean {
  return (
    lines.some((l) => l.type === 'since' && l.projectId === projectId && (last === undefined || l.at > last)) ||
    registry.listInvestigations(projectId).some((inv) => collectHumanInput(inv.id, registry.readHistory(projectId, inv.id), last).length > 0)
  );
}

export interface LoopInspector {
  /** Counts the project's metrics, records what became due and inspects it, unless the user did nothing since the last run. */
  inspect: (projectId: string) => Promise<void>;
  /** Moves on the inspections whose question the user answered: shows the verdict, asks once more or hands over. Needs no claude. */
  reveal: (projectId: string) => void;
}

export interface LoopInspectorOptions {
  registry: WorkspaceRegistry;
  store: DraftStore;
  /** Inspects what became due; without it triggers are only recorded. */
  run?: RunClaude;
  log?: (message: string) => void;
  now?: () => string;
  /** The graph checks the inspector's own writes go through, read on each write. */
  invariantsMode?: () => InvariantsMode;
}

export function createLoopInspector({ registry, store, run, log = () => {}, now = () => new Date().toISOString(), invariantsMode = () => 'warn' }: LoopInspectorOptions): LoopInspector {
  const reveal = (projectId: string) => {
    const lines = store.read();
    const outcomes = lines.filter((l) => l.type === 'inspection-outcome' && l.projectId === projectId);
    for (const line of lines) {
      if (line.type !== 'inspection' || line.projectId !== projectId || !line.investigationId || !line.nodeId) continue;
      const { investigationId, nodeId } = line;
      const mine = outcomes.filter((o) => o.type === 'inspection-outcome' && o.investigationId === investigationId);
      if (mine.some((o) => o.type === 'inspection-outcome' && o.final)) continue;
      const before = mine.at(-1);
      try {
        // A declared inspection's key is the declaring node; the agent is told to settle it.
        const target = line.key.includes('/') ? `${projectId}/${line.key}` : undefined;
        const result = revealInspection(registry, projectId, { ...line, investigationId, nodeId }, target, invariantsMode());
        if (!result) continue;
        const first = result.first ?? (before?.type === 'inspection-outcome' ? before.first : undefined);
        store.append({
          type: 'inspection-outcome',
          projectId,
          at: now(),
          key: line.key,
          investigationId,
          ...(line.verdict ? { verdict: line.verdict } : {}),
          ...(first ? { first } : {}),
          ...(result.final ? { final: result.final } : {}),
        });
      } catch (error) {
        log(`revealing the inspection in ${projectId}/${investigationId} failed: ${errorMessage(error)}`);
      }
    }
  };
  return {
    reveal,
    inspect: async (projectId) => {
      reveal(projectId);
      const at = now();
      const lines = store.read();
      const runs = lines.filter((l) => l.type === 'inspect' && l.projectId === projectId);
      const last = runs.at(-1)?.at;
      const investigations = registry.listInvestigations(projectId);
      if (!userActive(registry, lines, projectId, last)) return;
      const declarations = investigations
        .filter((inv) => inv.status === 'active')
        .flatMap((inv) => Object.values(registry.getInvestigation(projectId, inv.id)?.store.getGraph().nodes ?? {}).flatMap((node) => parseDeclaration(inv.id, node) ?? []));
      const repeatedAfter = new Date(Date.parse(at) - REPEAT_DAYS * DAY_MS).toISOString();
      const recent = new Set(runs.filter((l) => l.at > repeatedAfter).flatMap((l) => (l.type === 'inspect' ? l.triggers.map((t) => t.key) : [])));
      // What the event logs say is counted beside what the file records.
      const counted = [...lines, ...eventLogLines(registry, projectId, at)];
      const due = evaluate(counted, declarations, projectId, at);
      // Unrecorded, the next run would not know this one happened and would ask claude again.
      if (store.append({ type: 'inspect', projectId, at, triggers: due.filter((t) => !recent.has(t.key)) }) === false || !run) return;
      const retryAfter = new Date(Date.parse(at) - RETRY_DAYS * DAY_MS).toISOString();
      // What the inspector writes for the user is in the language they write in themselves.
      let locale: ReturnType<typeof localeOf> | undefined;
      const language = () => (locale ??= localeOf(investigations.flatMap((inv) => collectHumanInput(inv.id, registry.readHistory(projectId, inv.id), undefined).map((i) => i.text))));
      for (const trigger of due) {
        const past = lines.filter((l) => l.type === 'inspection' && l.projectId === projectId && l.key === trigger.key);
        const last = past.at(-1);
        // Counted from the user's final choice when there was one, so answering late does not bring it straight back.
        const settled = lines.filter((l) => l.type === 'inspection-outcome' && l.projectId === projectId && l.key === trigger.key && l.final !== undefined).at(-1)?.at;
        const lastAt = last && settled && settled > last.at ? settled : last?.at;
        if (last && lastAt! > (last.type === 'inspection' && last.error ? retryAfter : repeatedAfter)) continue;
        // The user has yet to choose in the investigation an earlier inspection opened.
        if (past.some((l) => l.type === 'inspection' && l.investigationId && registry.getInvestigation(projectId, l.investigationId)?.meta.status === 'active')) continue;
        const declaration = declarations.find((d) => `${d.investigationId}/${d.nodeId}` === trigger.key);
        const from = declaration?.since ?? new Date(Date.parse(at) - WINDOW_DAYS * DAY_MS).toISOString();
        const line = { type: 'inspection' as const, projectId, at, key: trigger.key, metric: trigger.metric };
        try {
          const scenes = collectScenes(trigger.metric, { registry, lines: counted, projectId, from, to: at, locale: language() });
          // The journeys in use that name this metric say what the feature is for beyond itself.
          const journeys = registry
            .listJourneys(projectId)
            .items.filter((j) => !j.archived && j.metrics?.includes(trigger.metric))
            .map((j) => j.title);
          const result = await runInspection(
            run,
            declaration?.subject ?? METRIC_SUBJECTS[trigger.metric],
            trigger,
            scenes,
            (usage) => store.append({ type: 'usage', projectId, at: now(), by: 'inspect', ...usage }),
            journeys,
            language(),
          );
          // Keep needs nothing from the user, and extend has nothing to show them yet.
          const opened = result.verdict === 'fix' || result.verdict === 'remove' ? openInspectionInvestigation(registry, projectId, trigger.metric, trigger, scenes, journeys, { locale: language(), name: declaration?.subject.split('\n')[0], invariantsMode: invariantsMode() }) : {};
          store.append({ ...line, verdict: result.verdict, reason: result.reason, scenes: result.scenes, ...opened, ...(journeys.length > 0 ? { journeys: journeys.length } : {}) });
        } catch (error) {
          const message = errorMessage(error);
          log(`loop inspection of ${trigger.key} in ${projectId} failed: ${message}`);
          store.append({ ...line, error: message.slice(0, 500) });
        }
      }
    },
  };
}
