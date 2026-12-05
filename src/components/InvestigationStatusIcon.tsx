import { Archive, Circle, CircleCheck } from 'lucide-react';
import type { InvestigationStatus } from '../domain/workspace.ts';

const ICONS = {
  active: Circle,
  resolved: CircleCheck,
  archived: Archive,
} as const;

/** Shape, not color, tells the status apart: the colors belong to hypothesis statuses. */
export function InvestigationStatusIcon({ status }: { status: InvestigationStatus }) {
  const Icon = ICONS[status];
  return <Icon className={`inv-status-icon icon-xs inv-status-${status}`} aria-hidden />;
}
