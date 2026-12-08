import { ScrollText } from 'lucide-react';
import type { GraphNode } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { verificationDetailText } from '../domain/verificationDetail.ts';

/**
 * The inspector's Verification details section, read-only.
 *
 * Shows `detail` as Markdown with zoomable images and copyable code blocks.
 * AI agents author the details and upload images through MCP, the CLI or the
 * REST API.
 */
export function VerificationDetailSection({ node }: { node: GraphNode }) {
  const { t } = useI18n();
  const m = t.inspector.detail;
  const text = verificationDetailText(node);

  return (
    <section className="inspector-section detail-section" aria-label={m.title} data-field="detail">
      <div className="section-header">
        <span className="section-title">
          <ScrollText className="icon-xs" />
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
