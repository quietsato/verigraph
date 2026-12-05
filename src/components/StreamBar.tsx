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
}

/**
 * The app-level part of the header: connection state. Playback lives in the canvas dock,
 * the follow and slow toggles in the canvas controls, events in the side panel.
 */
export function SourceControl({
  connection,
  status,
  error,
  version,
  lastSeq,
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

      {error && (
        <span className="stream-error" role="alert" title={error}>
          {error}
        </span>
      )}
    </div>
  );
}
