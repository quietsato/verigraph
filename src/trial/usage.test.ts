import { expect, it } from 'vitest';
import { add, clock, stageOf, type Usage } from './usage.ts';

it('reports the observed state, including a return from waiting', () => {
  const kinds = { symptom: 1, objective: 1, hypothesis: 0, evidence: 0, conclusion: 0, decision: 0, next_action: 0 };
  expect(stageOf(kinds, 0)).toBe('start');
  kinds.hypothesis++;
  expect(stageOf(kinds, 0)).toBe('hypothesis');
  kinds.evidence++;
  expect(stageOf(kinds, 0)).toBe('checks');
  kinds.conclusion++;
  expect(stageOf(kinds, 1)).toBe('waiting');
  expect(stageOf(kinds, 0)).toBe('conclusion');
});

it('splits a view at phase boundaries without inferring a choice or resetting idle time', () => {
  const usage: Usage = {};
  const timer = clock(usage, 0);
  timer.switch(0, 'triage', 'A');
  timer.switch(30000, 'evidence', 'A');
  timer.flush(180000);
  expect(usage.triage?.A).toEqual({ms:30000, picks:0});
  expect(usage.evidence?.A).toEqual({ms:60000, picks:0});
  timer.activity(190000);
  timer.flush(191000);
  expect(usage.evidence?.A?.ms).toBe(61000);
});

it('excludes inactive segments and counts graph peeks separately', () => {
  const usage: Usage = {};
  const timer = clock(usage, 0);
  timer.switch(0, 'checks', 'C');
  timer.switch(1200, null, 'C');
  timer.switch(2400, 'checks', 'C');
  add(usage, 'checks', 'graph', 0, 1);
  timer.switch(3000, 'checks', 'graph');
  timer.flush(4200);
  expect(usage.checks).toEqual({ C: { ms: 1800, picks: 0 }, graph: { ms: 1200, picks: 1 } });
});
