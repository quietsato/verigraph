import { useEffect, useState } from 'react';
import type { CrossMention } from '../domain/crossMentions.ts';
import { requestJson } from '../sse/http.ts';
import { workspacePaths } from '../sse/protocol.ts';

export interface CrossMentions {
  /** Nodes of other investigations mentioning this one. */
  mentionedBy: readonly CrossMention[];
  /** This investigation's nodes mentioning another one. */
  mentions: readonly CrossMention[];
}

/**
 * The investigation's mentions both ways, fetched again whenever `revision` changes.
 * Pass something that changes with every investigation's graph, since a mention may be written in any of them.
 */
export function useCrossMentions(projectId: string | null, investigationId: string | null, revision: string): CrossMentions | null {
  const [state, setState] = useState<{ key: string; value: CrossMentions } | null>(null);
  const key = `${projectId}/${investigationId}`;
  useEffect(() => {
    if (!projectId || !investigationId) return;
    let live = true;
    requestJson<CrossMentions>(workspacePaths.mentions(projectId, investigationId)).then(
      (value) => live && setState({ key, value }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [projectId, investigationId, key, revision]);
  return state?.key === key ? state.value : null;
}
