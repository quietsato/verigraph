/**
 * Read-time (lazy) migration of a `state.json` from schema version 2 to 3.
 *
 * Version 3 (2026-12) added `graph.memos`, the inbox of notes the user wrote
 * without choosing a node. Every investigation starts with an empty inbox.
 * The next save writes the file back as version 3.
 *
 * To drop version 2 support, delete this file, its test and its entry in
 * `./index.ts`.
 */
export function migrateV2ToV3(state: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(state.investigations)) return { ...state, schemaVersion: 3 };
  return { ...state, schemaVersion: 3, investigations: state.investigations.map(migrateInvestigation) };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function migrateInvestigation(inv: unknown): unknown {
  if (!isRecord(inv) || !isRecord(inv.graph) || inv.graph.memos !== undefined) return inv;
  return { ...inv, graph: { ...inv.graph, memos: {} } };
}
