import { expect, it } from 'vitest';
import { savedBehavior } from '../behaviorSettings.ts';

it('keeps the valid saved settings and drops only the bad or unknown ones', () => {
  expect(savedBehavior({ nextStepAskMinutes: 20, autoPokeMinutes: 20_000, presetExtractHours: 1.5, invariantsMode: 'enforce', later: true })).toEqual({
    nextStepAskMinutes: 20,
    invariantsMode: 'enforce',
  });
});
