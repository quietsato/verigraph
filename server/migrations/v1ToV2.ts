/**
 * Read-time (lazy) migration of a `state.json` from schema version 1 to 2.
 *
 * Version 2 (2026-12, PR #8) removed the node fields `query`, `snippet`,
 * `confidence` and `references[].faviconUrl`. `query` and `snippet` move into
 * Markdown `detail` sections so what the inspector showed is kept; `confidence`
 * and `faviconUrl` are dropped. The next save writes the file back as version 2.
 *
 * To drop version 1 support, delete this file, its test and its entry in
 * `./index.ts`. A version 1 file is then refused as an unsupported version,
 * like any other unknown version.
 */
export function migrateV1ToV2(state: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(state.investigations)) return { ...state, schemaVersion: 2 };
  return { ...state, schemaVersion: 2, investigations: state.investigations.map(migrateInvestigation) };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasNonBlankText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function migrateInvestigation(inv: unknown): unknown {
  if (!isRecord(inv) || !isRecord(inv.graph) || !isRecord(inv.graph.nodes)) return inv;
  const nodes = Object.fromEntries(Object.entries(inv.graph.nodes).map(([id, node]) => [id, migrateNode(node)]));
  return { ...inv, graph: { ...inv.graph, nodes } };
}

function fencedSection(heading: string, body: string): string {
  let longest = 0;
  for (const match of body.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `#### ${heading}\n${fence}\n${body.replace(/\s+$/, '')}\n${fence}`;
}

function migrateNode(node: unknown): unknown {
  // A non-string detail is corrupt: leave the whole node, query and snippet
  // included, for validation to report instead of dropping any of it.
  if (!isRecord(node) || (node.detail !== undefined && typeof node.detail !== 'string')) return node;
  const { query, snippet, confidence: _confidence, ...rest } = node;
  const baseDetail = hasNonBlankText(rest.detail) ? rest.detail.replace(/\s+$/, '') : '';
  const appended: string[] = [];
  for (const [value, heading] of [
    [query, 'Query'],
    [snippet, 'Output'],
  ] as const) {
    if (hasNonBlankText(value) && !baseDetail.includes(value.trim())) {
      appended.push(fencedSection(heading, value));
    }
  }
  if (appended.length > 0) {
    rest.detail = [baseDetail, ...appended].filter(Boolean).join('\n\n');
  }
  if (Array.isArray(rest.references)) {
    rest.references = rest.references.map((ref) => {
      if (!isRecord(ref) || !Object.hasOwn(ref, 'faviconUrl')) return ref;
      const { faviconUrl: _faviconUrl, ...clean } = ref;
      return clean;
    });
  }
  return rest;
}
