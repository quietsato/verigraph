import { FastForward, Pause, Play, RotateCcw, ScrollText, StepForward } from 'lucide-react';
import type { ScenarioStatus } from '../sse/protocol';
import { STREAM_MODES, type StreamMode } from '../sse/streamMode';
import type { PlaybackControls, StreamConnection } from '../sse/useGraphStream';
import { phaseLabel } from './presentation';

const MODE_LABEL: Record<StreamMode, string> = {
  live: 'Live SSE',
  mock: 'Local Mock',
  static: 'Static Sample',
};

const CONNECTION_META: Record<StreamConnection, { label: string; tone: 'ok' | 'warn' | 'off' | 'error' }> = {
  connected: { label: 'SSE Connected', tone: 'ok' },
  connecting: { label: 'Connecting', tone: 'warn' },
  reconnecting: { label: 'Reconnecting', tone: 'warn' },
  disconnected: { label: 'Disconnected', tone: 'error' },
  local: { label: 'In-browser', tone: 'ok' },
  static: { label: 'Static', tone: 'off' },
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
  const conn = CONNECTION_META[connection];
  const streaming = mode !== 'static';
  const ready = status !== null && !busy && (mode === 'mock' || connection === 'connected');
  const playing = status?.playing ?? false;
  const complete = status?.complete ?? false;
  const progress = status?.progress;

  return (
    <div className="stream-bar" role="toolbar" aria-label="Stream and playback">
      <div className="segmented" role="tablist" aria-label="Data source">
        {STREAM_MODES.map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            className={mode === m ? 'is-on' : ''}
            onClick={() => onModeChange(m)}
          >
            {MODE_LABEL[m]}
          </button>
        ))}
      </div>

      <span className={`conn-badge tone-${conn.tone}`} role="status" title={streaming && status ? `${status.clients} SSE client(s)` : undefined}>
        <span className="conn-dot" />
        {conn.label}
      </span>

      {streaming && (
        <>
          <div className="filter-divider" />
          <div className="playback" role="group" aria-label="Playback">
            {playing ? (
              <button type="button" className="btn btn-primary" onClick={controls.pause} disabled={!ready}>
                <Pause size={13} />
                Pause
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={controls.play}
                disabled={!ready}
                title={complete ? 'Replay from the first step' : 'Play the scenario'}
              >
                <Play size={13} />
                {complete ? 'Replay' : 'Play'}
              </button>
            )}
            <button type="button" className="btn" onClick={controls.step} disabled={!ready || playing || complete}>
              <StepForward size={13} />
              Step
            </button>
            <button type="button" className="btn" onClick={controls.runAll} disabled={!ready || complete}>
              <FastForward size={13} />
              Run All
            </button>
            <button type="button" className="btn" onClick={controls.reset} disabled={!ready || (progress?.completed ?? 0) === 0}>
              <RotateCcw size={13} />
              Reset
            </button>
          </div>
          {progress && (
            <span className="step-badge" title={progress.nextStep ? `Next: ${progress.nextStep.title}` : 'Scenario complete'}>
              <span className="step-count">
                {progress.completed}/{progress.total}
              </span>
              {progress.phase && <span className="step-phase">{phaseLabel(progress.phase)}</span>}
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
          title={ignored > 0 ? `${ignored} duplicate/stale event(s) ignored by the reducer` : 'Show received events'}
        >
          <ScrollText size={13} />
          Events ({received})
          {ignored > 0 && <span className="chip-count">{ignored} dup</span>}
        </button>
      )}
    </div>
  );
}
