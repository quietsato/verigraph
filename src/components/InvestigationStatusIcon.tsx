import { Archive, Circle, CircleCheck } from 'lucide-react';
import type { InvestigationDisplayStatus } from '../domain/workspace.ts';

const ICONS = {
  active: Circle,
  done: CircleCheck,
  resolved: CircleCheck,
  archived: Archive,
} as const;

/** Shape tells the statuses apart; green marks the two that are finished, done drawn as an outline and resolved filled. */
export function InvestigationStatusIcon({ status }: { status: InvestigationDisplayStatus }) {
  const Icon = ICONS[status];
  return <Icon className={`inv-status-icon icon-xs inv-status-${status}`} aria-hidden />;
}
