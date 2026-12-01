import { ChevronDown, LocateFixed } from 'lucide-react';
import type { ScenarioStatus } from '../sse/protocol';
import { STREAM_MODES, type StreamMode } from '../sse/streamMode';
import type { StreamConnection } from '../sse/useGraphStream';
import { useI18n } from '../i18n/I18nContext';

const CONNECTION_TONE: Record<StreamConnection, 'ok' | 'warn' | 'off' | 'error'> = {
  connected: 'ok',
  connecting: 'warn',
  reconnecting: 'warn',
  disconnected: 'error',
  local: 'ok',
  static: 'off',
};

interface SourceControlProps {
  mode: StreamMode;
  connection: StreamConnection;
  status: ScenarioStatus | null;
  error: string | null;
  version: number;
  lastSeq: number;
  onModeChange: (mode: StreamMode) => void;
  /** Auto-follow of the latest updated node; the toggle shows only while streaming. */
  followLatest?: boolean;
  onFollowLatestChange?: (enabled: boolean) => void;
}

/**
 * The app-level part of the header: data source and connection state.
 * Playback lives in the canvas dock, events in the side panel.
 */
export function SourceControl({
  mode,
  connection,
  status,
  error,
  version,
  lastSeq,
  onModeChange,
  followLatest = false,
  onFollowLatestChange,
}: SourceControlProps) {
  const { t } = useI18n();
  const tone = CONNECTION_TONE[connection];
  const streaming = mode !== 'static';
  const playing = status?.playing ?? false;

  const sourceTitle = [
    t.header.modeMeta[mode],
    `v${version}`,
    streaming ? `seq ${lastSeq}` : null,
    streaming && status ? t.stream.clients(status.clients) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="header-controls">
      <div className="source-control" title={sourceTitle}>
        <span className={`conn-dot tone-${tone} ${playing ? 'is-pulsing' : ''}`} aria-hidden />
        <label className="source-select">
          <span className="visually-hidden">{t.stream.dataSource}</span>
          <select value={mode} onChange={(e) => onModeChange(e.target.value as StreamMode)}>
            {STREAM_MODES.map((m) => (
              <option key={m} value={m}>
                {t.stream.mode[m]}
              </option>
            ))}
          </select>
          <ChevronDown size={12} aria-hidden />
        </label>
        {streaming && (
          <span className={`conn-label tone-${tone}`} role="status">
            {t.stream.connection[connection]}
          </span>
        )}
      </div>

      {streaming && onFollowLatestChange && (
        <button
          type="button"
          className={`follow-toggle ${followLatest ? 'is-active' : ''}`}
          aria-pressed={followLatest}
          aria-label={t.follow.ariaLabel}
          title={followLatest ? t.follow.disableTitle : t.follow.enableTitle}
          onClick={() => onFollowLatestChange(!followLatest)}
        >
          <LocateFixed size={13} strokeWidth={2} aria-hidden />
          <span className="follow-toggle-label">{t.follow.label}</span>
        </button>
      )}

      {error && (
        <span className="stream-error" role="alert" title={error}>
          {error}
        </span>
      )}
    </div>
  );
}
