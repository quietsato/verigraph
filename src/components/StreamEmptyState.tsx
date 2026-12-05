import { Bot, FastForward, Image, Play, StepForward } from 'lucide-react';
import type { StreamMode } from '../sse/streamMode.ts';
import type { PlaybackControls } from '../sse/useGraphStream.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

interface StreamEmptyStateProps {
  mode: Exclude<StreamMode, 'static'>;
  ready: boolean;
  total: number;
  incidentId: string;
  controls: PlaybackControls;
  /**
   * Set for a live investigation without a scripted scenario: it fills up as
   * MCP / CLI agents write to it, so there is nothing to play.
   */
  agentDriven?: { title: string; projectId: string; investigationId: string } | null;
  onSwitchToStatic: () => void;
}

/** Shown over the canvas while a streamed graph has no nodes yet. */
export function StreamEmptyState({
  mode,
  ready,
  total,
  incidentId,
  controls,
  agentDriven = null,
  onSwitchToStatic,
}: StreamEmptyStateProps) {
  const { t } = useI18n();
  const copy = t.emptyState;

  if (agentDriven) {
    return (
      <div className="stream-empty">
        <div className="stream-empty-card">
          <p className="stream-empty-eyebrow">
            <Bot size={12} aria-hidden /> {copy.agentEyebrow}
          </p>
          <h2 className="stream-empty-title">{copy.agentTitle}</h2>
          <p className="stream-empty-hint">{copy.agentHint(agentDriven.title)}</p>
          <pre className="stream-empty-snippet">
            <code>
              {`npm run cli -- --project ${agentDriven.projectId} --investigation ${agentDriven.investigationId} \\\n  add-symptom --title "…"`}
            </code>
          </pre>
        </div>
      </div>
    );
  }

  return (
    <div className="stream-empty">
      <div className="stream-empty-card">
        <p className="stream-empty-eyebrow">{copy.eyebrow[mode]}</p>
        <h2 className="stream-empty-title">{copy.title}</h2>
        <p className="stream-empty-hint">{copy.hint(incidentId, total)}</p>
        <div className="stream-empty-actions">
          <button type="button" className="btn btn-primary" onClick={controls.play} disabled={!ready}>
            <Play size={13} />
            {copy.start[mode]}
          </button>
          <button type="button" className="btn" onClick={controls.step} disabled={!ready}>
            <StepForward size={13} />
            {copy.stepOnce}
          </button>
          <button type="button" className="btn" onClick={controls.runAll} disabled={!ready}>
            <FastForward size={13} />
            {copy.runFull}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onSwitchToStatic}>
            <Image size={13} />
            {copy.switchToStatic}
          </button>
        </div>
        {!ready && mode === 'live' && (
          <p className="stream-empty-note">
            {copy.waitingBefore}
            <code>npm run dev</code>
            {copy.waitingOr}
            <code>npm run preview</code>
            {copy.waitingAfter}
          </p>
        )}
      </div>
    </div>
  );
}
