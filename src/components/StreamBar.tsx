import { LocateFixed, Turtle } from 'lucide-react';
import type { ScenarioStatus } from '../sse/protocol.ts';
import type { StreamConnection } from '../sse/useGraphStream.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

const CONNECTION_TONE: Record<StreamConnection, 'ok' | 'warn' | 'error'> = {
  connected: 'ok',
  connecting: 'warn',
  reconnecting: 'warn',
  disconnected: 'error',
};

interface SourceControlProps {
  connection: StreamConnection;
  status: ScenarioStatus | null;
  error: string | null;
  version: number;
  lastSeq: number;
  /** Auto-follow of the latest updated node. */
  followLatest?: boolean;
  onFollowLatestChange?: (enabled: boolean) => void;
  /** Slow mode. */
  slowMode?: boolean;
  onSlowModeChange?: (enabled: boolean) => void;
  /** Writes slow mode is holding back. */
  backlog?: number;
  onFlushBacklog?: () => void;
}

/**
 * The app-level part of the header: connection state and how updates are shown.
 * Playback lives in the canvas dock, events in the side panel.
 */
export function SourceControl({
  connection,
  status,
  error,
  version,
  lastSeq,
  followLatest = false,
  onFollowLatestChange,
  slowMode = false,
  onSlowModeChange,
  backlog = 0,
  onFlushBacklog,
}: SourceControlProps) {
  const { t } = useI18n();
  const tone = CONNECTION_TONE[connection];
  const playing = status?.playing ?? false;

  const sourceTitle = [`v${version}`, `seq ${lastSeq}`, status ? t.stream.clients(status.clients) : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="header-controls">
      <div className="source-control" title={sourceTitle}>
        <span className={`conn-dot tone-${tone} ${playing ? 'is-pulsing' : ''}`} aria-hidden />
        <span className={`conn-label tone-${tone}`} role="status">
          {t.stream.connection[connection]}
        </span>
      </div>

      {onFollowLatestChange && (
        <button
          type="button"
          className={`follow-toggle ${followLatest ? 'is-active' : ''}`}
          aria-pressed={followLatest}
          aria-label={t.follow.ariaLabel}
          title={followLatest ? t.follow.disableTitle : t.follow.enableTitle}
          onClick={() => onFollowLatestChange(!followLatest)}
        >
          <LocateFixed strokeWidth={2} aria-hidden />
          <span className="follow-toggle-label">{t.follow.label}</span>
        </button>
      )}

      {onSlowModeChange && (
        <span className="slow-mode-group">
          <button
            type="button"
            className={`follow-toggle ${slowMode ? 'is-active' : ''}`}
            aria-pressed={slowMode}
            aria-label={t.slowMode.ariaLabel}
            title={slowMode ? t.slowMode.disableTitle : t.slowMode.enableTitle}
            onClick={() => onSlowModeChange(!slowMode)}
          >
            <Turtle strokeWidth={2} aria-hidden />
            <span className="follow-toggle-label">{t.slowMode.label}</span>
          </button>
          {backlog > 0 && onFlushBacklog && (
            <button type="button" className="slow-mode-backlog" title={t.slowMode.flushTitle} onClick={onFlushBacklog}>
              {t.slowMode.backlog(backlog)}
            </button>
          )}
        </span>
      )}

      {error && (
        <span className="stream-error" role="alert" title={error}>
          {error}
        </span>
      )}
    </div>
  );
}
