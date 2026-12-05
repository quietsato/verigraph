import { FastForward, Pause, Play, RotateCcw, StepForward } from 'lucide-react';
import type { ScenarioStatus } from '../sse/protocol.ts';
import type { PlaybackControls } from '../sse/useGraphStream.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { phaseLabel } from './presentation.ts';

interface PlaybackDockProps {
  status: ScenarioStatus | null;
  controls: PlaybackControls;
  ready: boolean;
}

/**
 * Floating scenario playback, docked at the bottom center of the canvas.
 * Only rendered once the graph has nodes; before that the empty state owns these actions.
 */
export function PlaybackDock({ status, controls, ready }: PlaybackDockProps) {
  const { t, content } = useI18n();
  const playing = status?.playing ?? false;
  const complete = status?.complete ?? false;
  const progress = status?.progress;

  const progressTitle = progress
    ? [
        progress.phase ? phaseLabel(progress.phase, t) : null,
        progress.nextStep ? t.stream.nextStep(content(progress.nextStep.title)) : t.stream.complete,
      ]
        .filter(Boolean)
        .join(' — ')
    : undefined;

  return (
    <div className={`playback-dock ${playing ? 'is-playing' : ''}`} role="toolbar" aria-label={t.stream.playback}>
      {playing ? (
        <button type="button" className="dock-btn dock-primary" onClick={controls.pause} disabled={!ready}>
          <span className="dock-live-dot" aria-hidden />
          <Pause className="icon-xs" />
          <span className="dock-label">{t.stream.pause}</span>
        </button>
      ) : (
        <button
          type="button"
          className="dock-btn dock-primary"
          onClick={controls.play}
          disabled={!ready}
          title={complete ? t.stream.replayTitle : t.stream.playTitle}
        >
          <Play className="icon-xs" />
          <span className="dock-label">{complete ? t.stream.replay : t.stream.play}</span>
        </button>
      )}
      <button
        type="button"
        className="dock-btn"
        onClick={controls.step}
        disabled={!ready || playing || complete}
        title={t.stream.step}
      >
        <StepForward className="icon-xs" />
        <span className="dock-label">{t.stream.step}</span>
      </button>
      <button
        type="button"
        className="dock-btn"
        onClick={controls.runAll}
        disabled={!ready || complete}
        title={t.stream.runAll}
      >
        <FastForward className="icon-xs" />
        <span className="dock-label">{t.stream.runAll}</span>
      </button>
      <button
        type="button"
        className="dock-btn dock-icon"
        onClick={controls.reset}
        disabled={!ready || (progress?.completed ?? 0) === 0}
        title={t.stream.resetTitle}
        aria-label={t.stream.resetTitle}
      >
        <RotateCcw className="icon-xs" />
      </button>
      {progress && (
        <>
          <span className="dock-sep" aria-hidden />
          <span className="step-pill" title={progressTitle}>
            {playing && <span className="visually-hidden">{t.stream.playing} </span>}
            {progress.completed}/{progress.total}
            <span className="step-track" aria-hidden>
              <span style={{ width: `${(progress.completed / Math.max(progress.total, 1)) * 100}%` }} />
            </span>
          </span>
        </>
      )}
    </div>
  );
}
