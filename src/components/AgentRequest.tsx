import { useState } from 'react';
import { Check, FilePen, Hourglass, MessageSquareCheck, MessageSquareReply, Send, TriangleAlert, Undo2 } from 'lucide-react';
import { answerEvidenceWarning, formatWaitTarget, type AwaitingAgentInfo, type AwaitingNodeInfo, type GraphNode } from '../domain/types.ts';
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
  // An answered question is the user's turn: settle it or send it back.
  if (awaiting.answer) {
    return (
      <span className="awaiting-pill" title={awaiting.answer.summary}>
        <MessageSquareCheck className="icon-xs" strokeWidth={2.5} aria-hidden />
        {t.agentRequest.answeredBadge}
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

/**
 * The user's open request on a node, with a button to withdraw it. Once an
 * agent answers a question the user asked, it shows the answer and its
 * evidence, with buttons to settle it or send it back.
 */
export function AgentRequestBanner({
  nodeId,
  nodes,
  awaiting,
  onWithdraw,
  onSettle,
  onSendBack,
  formatTime,
}: {
  nodeId: string;
  /** The graph's nodes, to judge the answer's evidence. */
  nodes: Readonly<Record<string, GraphNode>>;
  awaiting: AwaitingAgentInfo;
  onWithdraw?: () => Promise<boolean>;
  onSettle?: (answeredAt: string) => Promise<boolean>;
  onSendBack?: (answeredAt: string, reason: string) => Promise<boolean>;
  formatTime: (iso: string) => string;
}) {
  const { t } = useI18n();
  const name = useActorName();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const answer = awaiting.draft ? undefined : awaiting.answer;
  const run = (action: () => Promise<boolean>) => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };
  const warning = answer && answerEvidenceWarning(nodes, nodeId, { ...awaiting, answer });
  const evidenceWarning = warning && t.agentRequest.evidenceWarnings[warning];
  const hint = awaiting.draft ? t.agentRequest.draftHint : answer ? t.agentRequest.answeredHint : awaiting.origin === 'human' ? t.agentRequest.questionHint : t.agentRequest.handledHint;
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
      {awaiting.held && (
        <div className="agent-answer agent-held">
          <div className="stale-banner-head">
            <Hourglass size={12} strokeWidth={2.5} aria-hidden />
            <span className="stale-banner-title">{answer ? t.agentRequest.heldTitle : t.agentRequest.heldOpenTitle}</span>
            <span className="dag-node-spacer" />
            <time className="inspector-time" dateTime={awaiting.held.requestedAt}>
              {formatTime(awaiting.held.requestedAt)}
            </time>
          </div>
          <MarkdownSummary text={awaiting.held.ask} placement="left" className="awaiting-ask-text" />
        </div>
      )}
      {answer && (
        <div className="agent-answer">
          <div className="stale-banner-head">
            <MessageSquareCheck size={12} strokeWidth={2.5} aria-hidden />
            <span className="stale-banner-title">{t.agentRequest.answeredTitle}</span>
            <span className="dag-node-spacer" />
            <time className="inspector-time" dateTime={answer.answeredAt}>
              {formatTime(answer.answeredAt)}
            </time>
          </div>
          <MarkdownSummary text={answer.summary} placement="left" className="awaiting-ask-text" />
          {answer.nodeIds.length > 0 && (
            <MarkdownSummary text={`${t.agentRequest.answerEvidence}: ${answer.nodeIds.join(', ')}`} placement="left" className="awaiting-by" />
          )}
          {evidenceWarning && (
            <p className="agent-answer-warning" role="alert">
              <TriangleAlert size={12} strokeWidth={2.5} aria-hidden />
              {evidenceWarning}
            </p>
          )}
        </div>
      )}
      {answer && reason !== null ? (
        <form
          className="objective-form agent-request-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && reason.trim() && onSendBack) run(() => onSendBack(answer.answeredAt, reason.trim()));
          }}
        >
          <textarea
            className="objective-input"
            aria-label={t.agentRequest.sendBackLabel}
            placeholder={t.agentRequest.sendBackPlaceholder}
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !isImeKey(e)) {
                e.preventDefault();
                setReason(null);
              }
            }}
            autoFocus
          />
          <div className="awaiting-banner-foot">
            <span className="dag-node-spacer" />
            <button type="button" className="awaiting-secondary" disabled={busy} onClick={() => setReason(null)}>
              {t.agentRequest.cancel}
            </button>
            <button type="submit" className="awaiting-resolve" disabled={busy || !reason.trim()} aria-busy={busy}>
              <Undo2 size={12} aria-hidden />
              {t.agentRequest.sendBackSubmit}
            </button>
          </div>
        </form>
      ) : (
        <div className="awaiting-banner-foot">
          <span className="awaiting-by">
            {awaiting.requestedBy && !awaiting.draft ? `${t.agentRequest.requestedBy(name(awaiting.requestedBy))} · ` : ''}
            {hint}
          </span>
          <span className="dag-node-spacer" />
          {answer ? (
            <>
              {onSendBack && (
                <button type="button" className="awaiting-secondary" disabled={busy} onClick={() => setReason('')}>
                  <Undo2 size={12} aria-hidden />
                  {t.agentRequest.sendBack}
                </button>
              )}
              {onSettle && (
                <button type="button" className="awaiting-resolve" disabled={busy} aria-busy={busy} onClick={() => run(() => onSettle(answer.answeredAt))}>
                  <Check size={12} aria-hidden />
                  {t.agentRequest.settle}
                </button>
              )}
            </>
          ) : (
            onWithdraw && (
              <button type="button" className="awaiting-secondary" disabled={busy} aria-busy={busy} onClick={() => run(onWithdraw)}>
                {awaiting.draft ? t.agentRequest.discard : t.agentRequest.withdraw}
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}

/** "Ask the agent" button that opens a short form; used to send a node back with a note. */
export function AgentRequestComposer({ onRequest, suggestion = '' }: { suggestion?: string; onRequest: (ask: string) => Promise<boolean> }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  // Switching between options or criteria must not carry a draft into a different request.
  const [edits, setEdits] = useState<ReadonlyMap<string, string>>(() => new Map());
  const text = edits.get(suggestion) ?? suggestion;
  function setText(value?: string) {
    setEdits(previous => {
      const next = new Map(previous);
      if (value === undefined || value === suggestion) next.delete(suggestion);
      else next.set(suggestion, value);
      return next;
    });
  }
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <button type="button" className="objective-add agent-request-open" onClick={() => setOpen(true)}>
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
          setText(undefined);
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
