import { ScrollText } from 'lucide-react';
import type { GraphNode } from '../domain/types';
import { useI18n } from '../i18n/I18nContext';
import { MarkdownSummary } from './MarkdownSummary';
import { composeVerificationDetail } from './verificationDetail';

/**
 * The inspector's 検証詳細 / Verification details section, read-only.
 *
 * Shows `detail` (plus legacy `query` / `snippet`, composed into fenced code
 * blocks) as Markdown with zoomable images and copyable code blocks. AI agents
 * author the details and upload images through MCP, the CLI or the REST API.
 */
export function VerificationDetailSection({ node }: { node: GraphNode }) {
  const { t } = useI18n();
  const m = t.inspector.detail;
  const text = composeVerificationDetail(node, t);

  return (
    <section className="inspector-section detail-section" aria-label={m.title}>
      <div className="section-header">
        <span className="section-title">
          <ScrollText size={12} />
          {m.title}
        </span>
      </div>
      {text ? (
        <MarkdownSummary text={text} placement="left" className="detail-text" />
      ) : (
        <p className="detail-empty">{m.empty}</p>
      )}
    </section>
  );
}
