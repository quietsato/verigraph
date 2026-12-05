import { useEffect, useState } from 'react';
import { Hourglass, MessageSquareReply } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { formatElapsed } from '../i18n/relativeTime.ts';

/** The clock, ticking every minute: elapsed times grow, and investigations become stalled without any new event. */
export function useMinuteClock(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/**
 * "Waiting on agent (12 min)" while answers wait to be picked up, "Stopped
 * (40 min)" when the agent went quiet without asking anything.
 */
export function WaitPill({
  kind,
  since,
  now,
  compact = false,
  iconOnly = false,
}: {
  kind: 'agent' | 'stalled';
  since: string;
  now: number;
  compact?: boolean;
  iconOnly?: boolean;
}) {
  const { t, locale } = useI18n();
  const elapsed = formatElapsed(since, locale, now);
  const label = kind === 'agent' ? t.awaitingHuman.agentTurnFor(elapsed) : t.awaitingHuman.stalledFor(elapsed);
  const Icon = kind === 'agent' ? MessageSquareReply : Hourglass;
  return (
    <span
      className={`${kind === 'agent' ? 'ws-agent-turn-pill' : 'ws-stalled-pill'}${iconOnly ? ' is-icon-only' : ''}`}
      title={`${label} · ${new Date(since).toLocaleString(locale)}`}
    >
      <Icon className="icon-xs" strokeWidth={2.5} aria-hidden />
      {iconOnly ? <span className="visually-hidden">{label}</span> : compact ? <span aria-label={label}>{elapsed}</span> : label}
    </span>
  );
}
