import { Archive, Circle, CircleCheck } from 'lucide-react';
import type { InvestigationStatus } from '../domain/workspace';

const ICONS = {
  active: Circle,
  resolved: CircleCheck,
  archived: Archive,
} as const;

/** Shape, not color, tells the status apart: the colors belong to hypothesis statuses. */
export function InvestigationStatusIcon({ status }: { status: InvestigationStatus }) {
  const Icon = ICONS[status];
  return <Icon size={12} className={`inv-status-icon inv-status-${status}`} aria-hidden />;
}
