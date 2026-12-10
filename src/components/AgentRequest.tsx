import { useState } from 'react';
import { Check, FilePen, Hourglass, MessageSquareReply, Send } from 'lucide-react';
import { formatWaitTarget, type AwaitingAgentInfo, type AwaitingNodeInfo } from '../domain/types.ts';
import { isHumanActor, type ActorMeta } from '../domain/workspace.ts';
import { actorLabel } from '../graph/filter.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { useNodeRefs } from './NodeRefContext.tsx';
import { isImeKey, isSubmitChord } from './keys.ts';

/** Name to show for an actor: "you" for the user's own writes. */
export function useActorName(): (actor: ActorMeta) => string {
  const { t } = useI18n();
  return (actor) => (isHumanActor(actor) ? t.agentRequest.you : actorLabel(actor));
}

/** Outlined pill for a node whose request waits on an agent; same look as an answered human request. */
export function AwaitingAgentPill({ awaiting }: { awaiting: AwaitingAgentInfo }) {
  const { t } = useI18n();
  if (awaiting.draft) {
    return (
      <span className="draft-badge" title={awaiting.ask}>
        <FilePen className="icon-xs" strokeWidth={2.5} aria-hidden />
        {t.agentRequest.draftBadge}
      </span>
    );
  }
  return (
    <span className="answered-pill" title={awaiting.ask}>
      <MessageSquareReply size={10} strokeWidth={2.5} aria-hidden />
      {t.awaitingHuman.answeredBadge}
    </span>
  );
}

/** Muted pill for a node waiting on another investigation; it opens the target, and the tooltip carries the full target and the reason. */
export function AwaitingNodePill({ awaiting, compact = false }: { awaiting: AwaitingNodeInfo; compact?: boolean }) {
  const { t } = useI18n();
  const { openTarget } = useNodeRefs();
  const { investigationId, nodeId } = awaiting.target;
  const label = t.awaitingHuman.waitingOn(nodeId ? `${investigationId} ${nodeId}` : investigationId);
  return (
    <button
      type="button"
      className="answered-pill is-waiting is-link nodrag"
      title={`${formatWaitTarget(awaiting.target)}\n\n${awaiting.reason}`}
      aria-label={compact ? label : undefined}
      onClick={(e) => {
        // The node card selects on click; the pill opens the target instead.
        e.stopPropagation();
        openTarget(awaiting.target);
      }}
    >
      <Hourglass size={10} strokeWidth={2.5} aria-hidden />
      {compact ? t.awaitingHuman.waiting : label}
    </button>
  );
}

/** The user's open request on a node, with a button to withdraw it. */
export function AgentRequestBanner({
  awaiting,
  onWithdraw,
  formatTime,
}: {
  awaiting: AwaitingAgentInfo;
  onWithdraw?: () => Promise<boolean>;
  formatTime: (iso: string) => string;
}) {
  const { t } = useI18n();
  const name = useActorName();
  const [busy, setBusy] = useState(false);
  return (
    <div className={`awaiting-banner ${awaiting.draft ? 'is-draft' : 'is-answered'}`} role="status">
      <div className="stale-banner-head">
        <MessageSquareReply size={12} strokeWidth={2.5} aria-hidden />
        <span className="stale-banner-title">{awaiting.draft ? t.agentRequest.draftTitle : t.agentRequest.bannerTitle}</span>
        <span className="dag-node-spacer" />
        <time className="inspector-time" dateTime={awaiting.requestedAt}>
          {formatTime(awaiting.requestedAt)}
        </time>
      </div>
      <MarkdownSummary text={awaiting.ask} placement="left" className="awaiting-ask-text" />
      <div className="awaiting-banner-foot">
        <span className="awaiting-by">
          {awaiting.requestedBy && !awaiting.draft ? `${t.agentRequest.requestedBy(name(awaiting.requestedBy))} · ` : ''}
          {awaiting.draft ? t.agentRequest.draftHint : t.agentRequest.handledHint}
        </span>
        <span className="dag-node-spacer" />
        {onWithdraw && (
          <button
            type="button"
            className="awaiting-secondary"
            disabled={busy}
            aria-busy={busy}
            onClick={() => {
              setBusy(true);
              void onWithdraw().finally(() => setBusy(false));
            }}
          >
            {awaiting.draft ? t.agentRequest.discard : t.agentRequest.withdraw}
          </button>
        )}
      </div>
    </div>
  );
}

/** "Ask the agent" button that opens a short form; used to send a node back with a note. */
export function AgentRequestComposer({ onRequest }: { onRequest: (ask: string) => Promise<boolean> }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <button type="button" className="objective-add" onClick={() => setOpen(true)}>
        <Send size={12} aria-hidden />
        {t.agentRequest.open}
      </button>
    );
  }
  const submit = () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    void onRequest(text.trim())
      .then((ok) => {
        if (ok) {
          setText('');
          setOpen(false);
        }
      })
      .finally(() => setBusy(false));
  };
  return (
    <form
      className="objective-form agent-request-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onKeyDown={(e) => {
        if (isSubmitChord(e)) {
          e.preventDefault();
          submit();
        } else if (e.key === 'Escape' && !isImeKey(e)) {
          e.preventDefault();
          setOpen(false);
        }
      }}
    >
      <textarea
        className="objective-input"
        aria-label={t.agentRequest.askLabel}
        placeholder={t.agentRequest.askPlaceholder}
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoFocus
      />
      <div className="awaiting-banner-foot">
        <span className="submit-hint">{t.submitHint}</span>
        <span className="dag-node-spacer" />
        <button type="button" className="awaiting-secondary" disabled={busy} onClick={() => setOpen(false)}>
          {t.agentRequest.cancel}
        </button>
        <button type="submit" className="awaiting-resolve" disabled={busy || !text.trim()} aria-busy={busy}>
          <Check size={12} aria-hidden />
          {t.agentRequest.submit}
        </button>
      </div>
    </form>
  );
}
