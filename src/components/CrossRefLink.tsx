import type { KeyboardEvent, MouseEvent } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { useNodeRefs } from './NodeRefContext.tsx';

/**
 * A `<project>/<investigation>[ の <node>]` mention in free text. It opens that
 * investigation (and node) when the investigation exists; otherwise it stays plain text.
 */
export function CrossRefLink({
  text,
  projectId,
  investigationId,
  nodeId,
}: {
  text: string;
  projectId: string;
  investigationId: string;
  nodeId?: string;
}) {
  const { t, content } = useI18n();
  const { findInvestigation, openTarget } = useNodeRefs();
  const investigation = findInvestigation(projectId, investigationId);
  if (!investigation) return <>{text}</>;

  const open = (e: MouseEvent | KeyboardEvent) => {
    // Rows that host the link may be clickable themselves; the link wins.
    e.preventDefault();
    e.stopPropagation();
    openTarget({ projectId, investigationId, ...(nodeId ? { nodeId } : {}) });
  };
  return (
    <span
      role="link"
      tabIndex={0}
      className="cross-ref-link"
      title={t.crossRef.open(content(investigation.title) || investigationId, nodeId)}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter') open(e);
      }}
    >
      {text}
      <ArrowUpRight className="cross-ref-icon" size={11} strokeWidth={2.5} aria-hidden />
    </span>
  );
}
