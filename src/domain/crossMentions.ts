import type { HypothesisGraph } from './types.ts';

/** Characters that continue an ASCII identifier. A match must not touch one on either side. */
export const WORD_CHAR = 'A-Za-z0-9_';

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\\-/]/g, '\\$&');
}

/**
 * Matches `<project>/<investigation>`, optionally followed by `/<node>` or
 * `の <node>`, for the given project IDs. The node after `の` must look like a
 * generated ID (`C2`, `H10`) so ordinary prose after `の` is left alone.
 * Swallowing the trailing node keeps `verigraph/herdr の C2` from linking the
 * current investigation's own `C2`.
 */
export function createCrossRefPattern(projectIds: Iterable<string>): RegExp | null {
  const ids = [...new Set(projectIds)].filter((id) => id.length > 0);
  if (ids.length === 0) return null;
  ids.sort((a, b) => b.length - a.length || a.localeCompare(b));
  const alternation = ids.map(escapeRegExp).join('|');
  return new RegExp(
    `(?<![${WORD_CHAR}./-])(${alternation})/([a-z0-9_-]{1,64})(?:/([${WORD_CHAR}-]+)|\\s*の\\s*([A-Za-z]+[0-9]+))?(?![${WORD_CHAR}])`,
    'g',
  );
}

/** A node's text naming another investigation, or a node in one. */
export interface CrossMention {
  /** The mentioning node, as `project/investigation/node`. */
  from: string;
  /** The mentioned investigation, as `project/investigation`. */
  to: string;
  /** The mentioned node, when the text names one. */
  toNodeId?: string;
}

export interface MentionSource {
  projectId: string;
  investigationId: string;
  graph: HypothesisGraph;
}

/**
 * Every mention of another investigation in the nodes' title, summary and detail,
 * one per mentioning node and target. Mentions of the node's own investigation are left out.
 */
export function collectCrossMentions(sources: readonly MentionSource[], projectIds: Iterable<string>): CrossMention[] {
  const pattern = createCrossRefPattern(projectIds);
  if (!pattern) return [];
  const mentions: CrossMention[] = [];
  for (const { projectId, investigationId, graph } of sources) {
    const self = `${projectId}/${investigationId}`;
    for (const node of Object.values(graph.nodes)) {
      const from = `${self}/${node.id}`;
      const seen = new Set<string>();
      for (const match of [node.title, node.summary, node.detail].join('\n').matchAll(pattern)) {
        const to = `${match[1]}/${match[2]}`;
        const toNodeId = match[3] ?? match[4];
        const key = `${to}/${toNodeId ?? ''}`;
        if (to === self || seen.has(key)) continue;
        seen.add(key);
        mentions.push({ from, to, ...(toNodeId ? { toNodeId } : {}) });
      }
    }
  }
  return mentions;
}
