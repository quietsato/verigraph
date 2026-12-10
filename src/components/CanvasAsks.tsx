import { ChevronDown, ChevronUp, Hand } from 'lucide-react';
import { useState } from 'react';
import type { HumanAnswer } from '../domain/graphStore.ts';
import type { GraphNode } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { isCompactNow } from '../layout/compact.ts';
import { AwaitingHumanForm } from './InspectorPanel.tsx';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { NodeRefTag } from './NodeRefTag.tsx';

/**
 * Open questions float over the canvas, in full and answerable in place, whether or not the side panel is open.
 * The inbox leaves archived investigations out, so for them this is the only place the questions surface.
 */
export function CanvasAsks({
  archived,
  nodes,
  onRespond,
  onDismiss,
}: {
  archived: boolean;
  nodes: readonly GraphNode[];
  onRespond: (nodeId: string, answer: HumanAnswer, draft: boolean) => Promise<boolean>;
  onDismiss: (nodeId: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  // A phone's canvas is too short to show the open card and the graph at once; the Overview tab answers the same questions.
  const [collapsed, setCollapsed] = useState(isCompactNow);
  if (nodes.length === 0) return null;
  const title = archived ? t.awaitingHuman.archivedAsksTitle : t.awaitingHuman.sectionTitle;
  return (
    <section className="canvas-asks" aria-label={`${title} (${nodes.length})`}>
      <h3 className="canvas-asks-head">
        <Hand className="icon-xs" aria-hidden="true" />
        <span className="canvas-asks-head-text">
          {title}
          <span className="needs-review-count">{nodes.length}</span>
        </span>
        <button
          type="button"
          className="icon-btn"
          aria-expanded={!collapsed}
          aria-label={collapsed ? t.awaitingHuman.asksExpand : t.awaitingHuman.asksCollapse}
          title={collapsed ? t.awaitingHuman.asksExpand : t.awaitingHuman.asksCollapse}
          onClick={() => setCollapsed((c) => !c)}
        >
          {collapsed ? <ChevronDown className="icon-xs" /> : <ChevronUp className="icon-xs" />}
        </button>
      </h3>
      {!collapsed && nodes.map((node) => (
        <div key={node.id} className="canvas-asks-row">
          <div className="canvas-asks-title">
            <NodeRefTag id={node.id} placement="bottom" />
            <span id={`canvas-ask-${node.id}`}>{node.title}</span>
          </div>
          <MarkdownSummary text={node.awaitingHuman!.ask} variant="block" className="canvas-asks-ask" />
          <AwaitingHumanForm
            key={node.awaitingHuman!.requestedAt}
            ask={node.awaitingHuman!.ask}
            options={node.awaitingHuman!.options}
            multiSelect={node.awaitingHuman!.multiSelect}
            nodeId={node.id}
            onRespond={(answer, draft) => onRespond(node.id, answer, draft)}
            onDismiss={() => onDismiss(node.id)}
            labelledBy={`canvas-ask-${node.id}`}
            compact
          />
        </div>
      ))}
    </section>
  );
}
