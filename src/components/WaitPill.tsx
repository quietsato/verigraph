import { useEffect, useState } from 'react';
import { MessageSquareMore, MessageSquareReply, MessageSquareWarning } from 'lucide-react';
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
 * "Waiting on agent (12 min)" while answers wait to be picked up, and an
 * outlined amber pill while a finished agent waits for the next step. A stalled
 * investigation shows only a muted "40 min", icon or not asked: nothing waits
 * on anyone, and the tree's order already says how long it has been quiet.
 */
export function WaitPill({
  kind,
  since,
  now,
  compact = false,
  iconOnly = false,
  unread = false,
}: {
  kind: 'agent' | 'next' | 'stalled';
  since: string;
  now: number;
  compact?: boolean;
  iconOnly?: boolean;
  unread?: boolean;
}) {
  const { t, locale } = useI18n();
  const elapsed = formatElapsed(since, locale, now);
  const label =
    kind === 'next'
      ? t.awaitingHuman.nextStepFor(elapsed)
      : unread
        ? `${t.herdr.stalled} (${elapsed})`
        : kind === 'agent'
          ? t.awaitingHuman.agentTurnFor(elapsed)
          : t.awaitingHuman.stalledFor(elapsed);
  const title = `${label} · ${new Date(since).toLocaleString(locale)}`;
  if (kind === 'stalled') {
    return (
      <span className="ws-stalled-pill" role="img" title={title} aria-label={label}>
        {elapsed}
      </span>
    );
  }
  const Icon = kind === 'next' ? MessageSquareMore : unread ? MessageSquareWarning : MessageSquareReply;
  return (
    <span
      className={`ws-agent-turn-pill${kind === 'next' ? ' is-next' : ''}${unread ? ' is-unread' : ''}${iconOnly ? ' is-icon-only' : ''}`}
      title={title}
    >
      <Icon className="icon-xs" strokeWidth={2.5} aria-hidden />
      {iconOnly ? <span className="visually-hidden">{label}</span> : compact ? (
        <>
          <span aria-hidden>{elapsed}</span>
          <span className="visually-hidden">{label}</span>
        </>
      ) : (
        label
      )}
    </span>
  );
}

/** How many asks wait for the person; nothing when none. */
export function AwaitingCount({ count }: { count: number }) {
  const { t } = useI18n();
  if (count <= 0) return null;
  return (
    <span className="ws-awaiting-pill" role="img" aria-label={t.awaitingHuman.count(count)} title={t.awaitingHuman.count(count)}>
      {count}
    </span>
  );
}
