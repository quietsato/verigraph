import { Undo2 } from 'lucide-react';
import type { EvidenceNode } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

/** Icon-only pill for withdrawn evidence; the reason is in the tooltip and the accessible name. */
export function RetractedPill({ evidence }: { evidence: EvidenceNode }) {
  const { t } = useI18n();
  const label = t.evidence.retractedTitle(evidence.retractedReason);
  return (
    <span className="retracted-pill" title={label} aria-label={label} role="img">
      <Undo2 className="icon-xs" strokeWidth={2.5} aria-hidden />
    </span>
  );
}

/** Inspector banner for withdrawn evidence: why and when. */
export function RetractedBanner({ evidence, formatTime }: { evidence: EvidenceNode; formatTime: (iso: string) => string }) {
  const { t } = useI18n();
  return (
    <div className="stale-banner retracted-banner" role="status">
      <div className="stale-banner-head">
        <Undo2 className="icon-xs" strokeWidth={2.5} aria-hidden />
        <span className="stale-banner-title">{t.evidence.retracted}</span>
        {evidence.retractedAt && (
          <time className="retracted-banner-time" dateTime={evidence.retractedAt}>
            {formatTime(evidence.retractedAt)}
          </time>
        )}
      </div>
      <p className="stale-banner-reason">{evidence.retractedReason ?? t.evidence.retractedNoReason}</p>
    </div>
  );
}
