import { Archive, Circle, CircleCheck } from 'lucide-react';
import type { InvestigationDisplayStatus } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

const ICONS = {
  active: Circle,
  done: CircleCheck,
  resolved: CircleCheck,
  archived: Archive,
} as const;

/** Shape tells the statuses apart; green marks the two that are finished, done drawn as an outline and resolved filled. Named for screen readers, since the rows around it show the status only as this icon; the tooltip is opt-in so it does not hide a row's fuller one. */
export function InvestigationStatusIcon({ status, titled = false }: { status: InvestigationDisplayStatus; titled?: boolean }) {
  const { t } = useI18n();
  const Icon = ICONS[status];
  const label = t.workspace.status[status];
  return (
    <span className="inv-status-icon-wrap" role="img" aria-label={label} title={titled ? label : undefined}>
      <Icon className={`inv-status-icon icon-xs inv-status-${status}`} aria-hidden />
    </span>
  );
}
