import type { GraphStats } from '../graph/filter.ts';
import type { InvestigationPhase } from '../agent/scenarioRunner.ts';

export const views = ['A', 'B', 'C', 'graph'] as const;
export type View = typeof views[number];
export const stages = ['start', 'hypothesis', 'checks', 'conclusion', 'waiting'] as const;
export const playback = ['triage', 'hypotheses', 'evidence', 'convergence', 'resolution'] as const;
export type Stage = typeof stages[number] | InvestigationPhase;

export function stageOf(kinds: GraphStats['kinds'], waiting: number): Stage {
  if (waiting) return 'waiting';
  if (kinds.conclusion) return 'conclusion';
  if (kinds.evidence) return 'checks';
  return kinds.hypothesis ? 'hypothesis' : 'start';
}

type Counts = { ms: number; picks: number };
export type Usage = Partial<Record<Stage, Partial<Record<View, Counts>>>>;
export function add(usage: Usage, stage: Stage, view: View, ms: number, picks = 0) {
  if (ms <= 0 && !picks) return;
  const row = usage[stage] ??= {};
  const cell = row[view] ??= { ms: 0, picks: 0 };
  cell.ms += Math.max(0, ms);
  cell.picks += picks;
}

// Split intervals at visibility, stage and view boundaries. Changing stage alone
// must neither extend the idle deadline nor count as a deliberate selection.
export function clock(usage: Usage, now: number) {
  let last = now;
  let activeUntil = now + 90_000;
  let segment: { stage: Stage; view: View } | null = null;
  function flush(at: number) {
    if (segment) add(usage, segment.stage, segment.view, Math.min(activeUntil, at) - last);
    last = at;
  }
  return {
    flush,
    activity(at: number) { flush(at); activeUntil = at + 90_000; },
    switch(at: number, stage: Stage | null, view: View) {
      flush(at);
      segment = stage ? { stage, view } : null;
    },
  };
}
