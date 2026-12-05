import { useId } from 'react';
import { Users } from 'lucide-react';
import type { SessionPresence as Presence } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { formatRelativeTime } from '../i18n/relativeTime.ts';

/**
 * Quiet header pill counting the agent sessions writing to the shown
 * investigation. Hover or focus lists each session with its activity.
 */
export function SessionPresence({ sessions }: { sessions: readonly Presence[] }) {
  const { t, locale } = useI18n();
  const listId = useId();
  if (sessions.length === 0) return null;
  const sorted = [...sessions].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  return (
    <div className="presence">
      <button type="button" className="presence-pill" aria-describedby={listId}>
        <Users className="icon-xs" aria-hidden />
        {t.sessions.count(sessions.length)}
      </button>
      <div className="presence-popover" role="tooltip" id={listId}>
        <p className="presence-title">{t.sessions.title}</p>
        <ul className="presence-list">
          {sorted.map((s) => (
            <li key={s.sessionId}>
              <span className="presence-dot" aria-hidden />
              <span className="presence-name" title={s.sessionId}>
                {s.label?.trim() || s.sessionId}
              </span>
              <span className="presence-meta">
                {t.sessions.writes(s.writes)} · {t.sessions.lastSeen(formatRelativeTime(s.lastSeenAt, locale))}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
