import { describe, expect, it } from 'vitest';
import { DEFAULT_PR_GATE_CHECKS, parsePrGateConfig, prGateProblems, type PrGateClaim } from '../prGate.ts';
import type { GraphNode } from '../types.ts';

const node = (id: string, detail?: string) => ({ id, kind: 'evidence', title: id, ...(detail ? { detail } : {}) }) as unknown as GraphNode;
const nodes = { E1: node('E1'), E2: node('E2', 'Shot: ![open](/api/assets/a.png)') };
const always: PrGateClaim[] = ['typecheck', 'tests', 'rebased'].map((check) => ({ check, result: 'pass', evidence: 'E1' }));

describe('prGateProblems', () => {
  it('passes a complete report, with optional checks proven or skipped with a reason and the files', () => {
    const shown: PrGateClaim[] = [...always, { check: 'demo', result: 'pass', evidence: 'E2' }, { check: 'review', result: 'pass', evidence: 'E1' }];
    expect(prGateProblems(DEFAULT_PR_GATE_CHECKS, shown, nodes)).toEqual([]);
    const skipped: PrGateClaim[] = [...always, ...['demo', 'review'].map((check) => ({ check, result: 'na' as const, reason: 'Server only', files: ['server/kpis.ts'] }))];
    expect(prGateProblems(DEFAULT_PR_GATE_CHECKS, skipped, nodes)).toEqual([]);
  });

  it('names every check that is missing, unproven, wrongly skipped or unknown', () => {
    const claims: PrGateClaim[] = [
      { check: 'typecheck', result: 'na', reason: 'Docs only', files: ['README.md'] },
      { check: 'tests', result: 'pass', evidence: 'E9' },
      { check: 'demo', result: 'pass', evidence: 'E1' },
      { check: 'review', result: 'na' },
      { check: 'lint', result: 'pass', evidence: 'E1' },
    ];
    expect(prGateProblems(DEFAULT_PR_GATE_CHECKS, claims, nodes)).toEqual([
      'lint: not one of this project\'s checks',
      'typecheck: required check cannot be marked "na"',
      'tests: evidence must be an existing node ID',
      'rebased: not reported',
      'demo: evidence node E1 has no image in its detail',
      'review: "na" requires a reason and the changed files',
    ]);
  });
});

describe('parsePrGateConfig', () => {
  it('keeps the known fields and refuses a malformed list', () => {
    expect(parsePrGateConfig({ enabled: true, checks: [{ id: 'tests', title: ' Tests pass ', optional: true, extra: 1 }] })).toEqual({ enabled: true, checks: [{ id: 'tests', title: 'Tests pass', optional: true }] });
    expect(parsePrGateConfig({ enabled: true, checks: [] })).toMatch(/at least one check/);
    expect(parsePrGateConfig({ enabled: true, checks: [{ id: 'a', title: 'A' }, { id: 'a', title: 'B' }] })).toMatch(/unique id/);
    expect(parsePrGateConfig({ enabled: 'yes', checks: [{ id: 'a', title: 'A' }] })).toMatch(/enabled/);
  });
});
