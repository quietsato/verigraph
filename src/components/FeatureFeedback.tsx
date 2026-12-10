import { Send, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { postJson } from '../sse/http.ts';
import { FEEDBACK_API_PATH, FEEDBACK_NOTE_MAX, type FeedbackFeature, type FeedbackRequest, type FeedbackVote } from '../sse/protocol.ts';

/** What the reader has done here: pressed one of the two, or pressed bad and sent a note. */
export type FeedbackState = FeedbackVote | 'noted';

const storageKey = (feature: FeedbackFeature, scope: string) => `verigraph:feedback:${feature}:${scope}`;

/** Storage may be full or turned off: a press still counts, it is only not remembered across reloads. */
const quietly = <T,>(run: () => T): T | undefined => {
  try {
    return run();
  } catch {
    return undefined;
  }
};

/** Lets the reader press again in `scope`: call it when the thing they judged is over. */
export function clearFeedback(feature: FeedbackFeature, scope: string): void {
  quietly(() => localStorage.removeItem(storageKey(feature, scope)));
}

interface Props {
  feature: FeedbackFeature;
  /** What one press stands for; a press is remembered per scope, across reloads. */
  scope: string;
  projectId: string;
  investigationId?: string;
}

/** Good and bad buttons for one feature. One press per scope; after bad, an optional note. */
export function FeatureFeedback({ feature, scope, projectId, investigationId }: Props) {
  const key = storageKey(feature, scope);
  const [state, setState] = useState<FeedbackState | null>(() => {
    const stored = quietly(() => localStorage.getItem(key));
    return stored === 'good' || stored === 'bad' || stored === 'noted' ? stored : null;
  });
  const record = (next: FeedbackState, body: Pick<FeedbackRequest, 'vote' | 'note'>) => {
    setState(next);
    quietly(() => localStorage.setItem(key, next));
    // A KPI record only: the buttons must work on a server that keeps none.
    postJson(FEEDBACK_API_PATH, { projectId, investigationId, feature, ...body } satisfies FeedbackRequest).catch(() => {});
  };
  return <FeatureFeedbackView feature={feature} state={state} onVote={(vote) => record(vote, { vote })} onNote={(note) => record('noted', { note })} />;
}

/** The row itself: the question and the two buttons, and after bad the note field until a note is sent. */
export function FeatureFeedbackView({ feature, state, onVote, onNote }: { feature: FeedbackFeature; state: FeedbackState | null; onVote: (vote: FeedbackVote) => void; onNote: (note: string) => void }) {
  const f = useI18n().t.feedback;
  const [text, setText] = useState('');
  const voted = state !== null;
  const bad = state === 'bad' || state === 'noted';
  // The note field takes the focus only when bad was pressed here, not when a reload finds it already pressed.
  const pressedHere = useRef(false);
  // Locked with `aria-disabled`, not `disabled`: the pressed button keeps the focus and stays reachable by keyboard.
  const press = (vote: FeedbackVote) => {
    if (voted) return;
    pressedHere.current = true;
    onVote(vote);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) onNote(text.trim());
  };
  return (
    // An empty title, so a tooltip of what the row sits in does not show over it.
    <div className="feature-feedback" role="group" aria-label={f.question[feature]} title="">
      <span className="feature-feedback-q" aria-live="polite">
        {state === 'noted' ? f.noteSent : voted ? f.thanks : f.question[feature]}
      </span>
      <span className="feature-feedback-btns">
        <button type="button" className={`feature-feedback-btn${state === 'good' ? ' is-picked' : ''}`} aria-label={f.good} title={f.good} aria-pressed={state === 'good'} aria-disabled={voted} onClick={() => press('good')}>
          <ThumbsUp className="icon-xs" aria-hidden />
        </button>
        <button type="button" className={`feature-feedback-btn${bad ? ' is-picked' : ''}`} aria-label={f.bad} title={f.bad} aria-pressed={bad} aria-disabled={voted} onClick={() => press('bad')}>
          <ThumbsDown className="icon-xs" aria-hidden />
        </button>
      </span>
      {state === 'bad' && (
        <form className="feature-feedback-note" onSubmit={submit}>
          <input type="text" autoFocus={pressedHere.current} value={text} maxLength={FEEDBACK_NOTE_MAX} aria-label={f.noteLabel} placeholder={f.noteLabel} onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="feature-feedback-send" disabled={!text.trim()}>
            <Send className="icon-xs" aria-hidden />
            {f.send}
          </button>
        </form>
      )}
    </div>
  );
}
