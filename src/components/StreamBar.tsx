import { ChevronDown, FastForward, Pause, Play, RotateCcw, ScrollText, StepForward } from 'lucide-react';
import type { ScenarioStatus } from '../sse/protocol';
import { STREAM_MODES, type StreamMode } from '../sse/streamMode';
import type { PlaybackControls, StreamConnection } from '../sse/useGraphStream';
import { useI18n } from '../i18n/I18nContext';
import { phaseLabel } from './presentation';

const CONNECTION_TONE: Record<StreamConnection, 'ok' | 'warn' | 'off' | 'error'> = {
  connected: 'ok',
  connecting: 'warn',
  reconnecting: 'warn',
  disconnected: 'error',
  local: 'ok',
  static: 'off',
};

interface StreamControlsProps {
  mode: StreamMode;
  connection: StreamConnection;
  status: ScenarioStatus | null;
  controls: PlaybackControls;
  busy: boolean;
  error: string | null;
  received: number;
  ignored: number;
  version: number;
  lastSeq: number;
  logOpen: boolean;
  onModeChange: (mode: StreamMode) => void;
  onToggleLog: () => void;
}

/**
 * The right-hand side of the app header: data source, connection, playback and
 * the event-log toggle, kept on a single line.
 */
export function StreamControls({
  mode,
  connection,
  status,
  controls,
  busy,
  error,
  received,
  ignored,
  version,
  lastSeq,
  logOpen,
  onModeChange,
  onToggleLog,
}: StreamControlsProps) {
  const { t, content } = useI18n();
  const tone = CONNECTION_TONE[connection];
  const streaming = mode !== 'static';
  const ready = status !== null && !busy && (mode === 'mock' || connection === 'connected');
  const playing = status?.playing ?? false;
  const complete = status?.complete ?? false;
  const progress = status?.progress;

  const sourceTitle = [
    t.header.modeMeta[mode],
    `v${version}`,
    streaming ? `seq ${lastSeq}` : null,
    streaming && status ? t.stream.clients(status.clients) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const progressTitle = progress
    ? [
        progress.phase ? phaseLabel(progress.phase, t) : null,
        progress.nextStep ? t.stream.nextStep(content(progress.nextStep.title)) : t.stream.complete,
      ]
        .filter(Boolean)
        .join(' — ')
    : undefined;

  return (
    <div className="header-controls" role="toolbar" aria-label={t.stream.toolbar}>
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

      {error && (
        <span className="stream-error" role="alert" title={error}>
          {error}
        </span>
      )}

      {streaming && (
        <>
          <span className="header-sep" aria-hidden />
          <div className="playback" role="group" aria-label={t.stream.playback}>
            {playing ? (
              <button type="button" className="btn btn-primary" onClick={controls.pause} disabled={!ready}>
                <Pause size={12} />
                {t.stream.pause}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={controls.play}
                disabled={!ready}
                title={complete ? t.stream.replayTitle : t.stream.playTitle}
              >
                <Play size={12} />
                {complete ? t.stream.replay : t.stream.play}
              </button>
            )}
            <button type="button" className="btn btn-quiet" onClick={controls.step} disabled={!ready || playing || complete}>
              <StepForward size={12} />
              {t.stream.step}
            </button>
            <button type="button" className="btn btn-quiet" onClick={controls.runAll} disabled={!ready || complete}>
              <FastForward size={12} />
              {t.stream.runAll}
            </button>
            <button
              type="button"
              className="btn btn-quiet btn-icon"
              onClick={controls.reset}
              disabled={!ready || (progress?.completed ?? 0) === 0}
              title={t.stream.resetTitle}
              aria-label={t.stream.resetTitle}
            >
              <RotateCcw size={12} />
            </button>
            {progress && (
              <span className="step-pill" title={progressTitle}>
                {progress.completed}/{progress.total}
                <span className="step-track" aria-hidden>
                  <span style={{ width: `${(progress.completed / Math.max(progress.total, 1)) * 100}%` }} />
                </span>
              </span>
            )}
          </div>
          <span className="header-sep" aria-hidden />
          <button
            type="button"
            className={`btn btn-quiet ${logOpen ? 'is-active' : ''}`}
            aria-pressed={logOpen}
            onClick={onToggleLog}
            title={ignored > 0 ? t.stream.ignoredTitle(ignored) : t.stream.showEventsTitle}
          >
            <ScrollText size={12} />
            {t.stream.events(received)}
          </button>
        </>
      )}
    </div>
  );
}
