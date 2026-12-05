import { migrateV1ToV2 } from './v1ToV2.ts';
import { migrateV2ToV3 } from './v2ToV3.ts';

export type Migration = (state: Record<string, unknown>) => Record<string, unknown>;

/**
 * One migration per older schema version, each lifting a state exactly one
 * version. Add an entry when `PERSISTED_SCHEMA_VERSION` goes up; remove an
 * entry with its file to stop reading that version.
 */
const MIGRATIONS: ReadonlyMap<number, Migration> = new Map([
  [1, migrateV1ToV2],
  [2, migrateV2ToV3],
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Lifts a parsed `state.json` to the current schema version, one version at a
 * time. Anything without a migration is returned unchanged and left to
 * validation: the current version, unknown versions and non-objects alike.
 */
export function upgradePersistedState(value: unknown, migrations: ReadonlyMap<number, Migration> = MIGRATIONS): unknown {
  let state = value;
  for (;;) {
    if (!isRecord(state)) return state;
    const from = state.schemaVersion;
    const migrate = typeof from === 'number' ? migrations.get(from) : undefined;
    if (!migrate) return state;
    const next = migrate(state);
    // Requiring exactly one step catches skipped versions and rules out loops.
    if (!isRecord(next) || next.schemaVersion !== (from as number) + 1) {
      throw new Error(`migration from schemaVersion ${String(from)} must return schemaVersion ${String((from as number) + 1)}`);
    }
    state = next;
  }
}
