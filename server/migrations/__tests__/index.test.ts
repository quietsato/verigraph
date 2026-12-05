import { describe, expect, it } from 'vitest';
import { upgradePersistedState, type Migration } from '..';

const step = (to: number): Migration => (state) => ({ ...state, schemaVersion: to, [`v${to}`]: true });

describe('upgradePersistedState', () => {
  it('chains migrations one version at a time up to the newest', () => {
    const migrations = new Map<number, Migration>([
      [1, step(2)],
      [2, step(3)],
    ]);
    expect(upgradePersistedState({ schemaVersion: 1 }, migrations)).toEqual({ schemaVersion: 3, v2: true, v3: true });
  });

  it('returns anything without a migration unchanged', () => {
    const migrations = new Map<number, Migration>([[1, step(2)]]);
    for (const value of [{ schemaVersion: 2 }, { schemaVersion: 99 }, { schemaVersion: '1' }, {}, null, [1], 'x']) {
      expect(upgradePersistedState(value, migrations)).toBe(value);
    }
  });

  it('throws when a migration does not lift the version by exactly one', () => {
    const stays = new Map<number, Migration>([[1, (state) => ({ ...state })]]);
    const skips = new Map<number, Migration>([[1, step(3)]]);
    expect(() => upgradePersistedState({ schemaVersion: 1 }, stays)).toThrow(/must return schemaVersion 2/);
    expect(() => upgradePersistedState({ schemaVersion: 1 }, skips)).toThrow(/must return schemaVersion 2/);
  });
});
