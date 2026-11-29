import { FastForward, Image, Play, StepForward } from 'lucide-react';
import type { StreamMode } from '../sse/streamMode';
import type { PlaybackControls } from '../sse/useGraphStream';

interface StreamEmptyStateProps {
  mode: Exclude<StreamMode, 'static'>;
  ready: boolean;
  total: number;
  controls: PlaybackControls;
  onSwitchToStatic: () => void;
}

/** Shown over the canvas while a streamed graph has no nodes yet. */
export function StreamEmptyState({ mode, ready, total, controls, onSwitchToStatic }: StreamEmptyStateProps) {
  return (
    <div className="stream-empty">
      <div className="stream-empty-card">
        <p className="stream-empty-eyebrow">{mode === 'live' ? 'Live SSE · localhost' : 'Local mock stream'}</p>
        <h2 className="stream-empty-title">The investigation hasn’t started yet</h2>
        <p className="stream-empty-hint">
          Drive the INC-4127 agent through its {total || ''} steps and watch the hypothesis DAG grow event by event.
        </p>
        <div className="stream-empty-actions">
          <button type="button" className="btn btn-primary" onClick={controls.play} disabled={!ready}>
            <Play size={13} />
            {mode === 'live' ? 'Start Live Stream' : 'Start Mock Stream'}
          </button>
          <button type="button" className="btn" onClick={controls.step} disabled={!ready}>
            <StepForward size={13} />
            Step Once
          </button>
          <button type="button" className="btn" onClick={controls.runAll} disabled={!ready}>
            <FastForward size={13} />
            Run Full Scenario
          </button>
          <button type="button" className="btn btn-ghost" onClick={onSwitchToStatic}>
            <Image size={13} />
            Switch to Static Sample
          </button>
        </div>
        {!ready && mode === 'live' && (
          <p className="stream-empty-note">Waiting for the SSE endpoint… run <code>npm run dev</code> or <code>npm run preview</code>.</p>
        )}
      </div>
    </div>
  );
}
