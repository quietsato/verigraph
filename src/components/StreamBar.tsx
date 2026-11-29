import { FastForward, Pause, Play, RotateCcw, ScrollText, StepForward } from 'lucide-react';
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

interface StreamBarProps {
  mode: StreamMode;
  connection: StreamConnection;
  status: ScenarioStatus | null;
  controls: PlaybackControls;
  busy: boolean;
  error: string | null;
  received: number;
  ignored: number;
  logOpen: boolean;
  onModeChange: (mode: StreamMode) => void;
  onToggleLog: () => void;
}

export function StreamBar({
  mode,
  connection,
  status,
  controls,
  busy,
  error,
  received,
  ignored,
  logOpen,
  onModeChange,
  onToggleLog,
}: StreamBarProps) {
  const { t, content } = useI18n();
  const tone = CONNECTION_TONE[connection];
  const streaming = mode !== 'static';
  const ready = status !== null && !busy && (mode === 'mock' || connection === 'connected');
  const playing = status?.playing ?? false;
  const complete = status?.complete ?? false;
  const progress = status?.progress;

  return (
    <div className="stream-bar" role="toolbar" aria-label={t.stream.toolbar}>
      <div className="segmented" role="tablist" aria-label={t.stream.dataSource}>
        {STREAM_MODES.map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            className={mode === m ? 'is-on' : ''}
            onClick={() => onModeChange(m)}
          >
            {t.stream.mode[m]}
          </button>
        ))}
      </div>

      <span className={`conn-badge tone-${tone}`} role="status" title={streaming && status ? t.stream.clients(status.clients) : undefined}>
        <span className="conn-dot" />
        {t.stream.connection[connection]}
      </span>

      {streaming && (
        <>
          <div className="filter-divider" />
          <div className="playback" role="group" aria-label={t.stream.playback}>
            {playing ? (
              <button type="button" className="btn btn-primary" onClick={controls.pause} disabled={!ready}>
                <Pause size={13} />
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
                <Play size={13} />
                {complete ? t.stream.replay : t.stream.play}
              </button>
            )}
            <button type="button" className="btn" onClick={controls.step} disabled={!ready || playing || complete}>
              <StepForward size={13} />
              {t.stream.step}
            </button>
            <button type="button" className="btn" onClick={controls.runAll} disabled={!ready || complete}>
              <FastForward size={13} />
              {t.stream.runAll}
            </button>
            <button type="button" className="btn" onClick={controls.reset} disabled={!ready || (progress?.completed ?? 0) === 0}>
              <RotateCcw size={13} />
              {t.stream.reset}
            </button>
          </div>
          {progress && (
            <span className="step-badge" title={progress.nextStep ? t.stream.nextStep(content(progress.nextStep.title)) : t.stream.complete}>
              <span className="step-count">
                {progress.completed}/{progress.total}
              </span>
              {progress.phase && <span className="step-phase">{phaseLabel(progress.phase, t)}</span>}
              <span className="step-track" aria-hidden>
                <span style={{ width: `${(progress.completed / Math.max(progress.total, 1)) * 100}%` }} />
              </span>
            </span>
          )}
        </>
      )}

      {error && (
        <span className="stream-error" role="alert" title={error}>
          {error}
        </span>
      )}

      <div className="filter-spacer" />

      {streaming && (
        <button
          type="button"
          className={`btn btn-ghost ${logOpen ? 'is-active' : ''}`}
          aria-pressed={logOpen}
          onClick={onToggleLog}
          title={ignored > 0 ? t.stream.ignoredTitle(ignored) : t.stream.showEventsTitle}
        >
          <ScrollText size={13} />
          {t.stream.events(received)}
          {ignored > 0 && <span className="chip-count">{t.stream.duplicates(ignored)}</span>}
        </button>
      )}
    </div>
  );
}
