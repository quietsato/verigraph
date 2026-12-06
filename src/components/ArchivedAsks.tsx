import { ChevronDown, ChevronUp, Hand } from 'lucide-react';
import { useState } from 'react';
import type { HumanAnswer } from '../domain/graphStore.ts';
import type { GraphNode } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { AwaitingHumanForm } from './InspectorPanel.tsx';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { NodeRefTag } from './NodeRefTag.tsx';

/**
 * The inbox leaves archived investigations out, so their open questions float over the canvas instead,
 * in full and answerable in place, whether or not the side panel is open.
 */
export function ArchivedAsks({
  archived,
  nodes,
  onRespond,
}: {
  archived: boolean;
  nodes: readonly GraphNode[];
  onRespond: (nodeId: string, answer: HumanAnswer) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState(false);
  if (!archived || nodes.length === 0) return null;
  const title = t.awaitingHuman.archivedAsksTitle(nodes.length);
  return (
    <section className="archived-asks" aria-label={title}>
      <h3 className="archived-asks-head">
        <Hand className="icon-xs" aria-hidden="true" />
        <span className="archived-asks-head-text">{title}</span>
        <button
          type="button"
          className="icon-btn"
          aria-expanded={!collapsed}
          aria-label={collapsed ? t.awaitingHuman.archivedAsksExpand : t.awaitingHuman.archivedAsksCollapse}
          title={collapsed ? t.awaitingHuman.archivedAsksExpand : t.awaitingHuman.archivedAsksCollapse}
          onClick={() => setCollapsed((c) => !c)}
        >
          {collapsed ? <ChevronDown className="icon-xs" /> : <ChevronUp className="icon-xs" />}
        </button>
      </h3>
      {!collapsed && nodes.map((node) => (
        <div key={node.id} className="archived-asks-row">
          <div className="archived-asks-title">
            <NodeRefTag id={node.id} placement="bottom" />
            <span id={`archived-ask-${node.id}`}>{node.title}</span>
          </div>
          <MarkdownSummary text={node.awaitingHuman!.ask} variant="block" className="archived-asks-ask" />
          <AwaitingHumanForm
            key={node.awaitingHuman!.requestedAt}
            options={node.awaitingHuman!.options}
            onRespond={(answer) => onRespond(node.id, answer)}
            labelledBy={`archived-ask-${node.id}`}
            compact
          />
        </div>
      ))}
    </section>
  );
}
