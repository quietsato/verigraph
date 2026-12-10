import { useState } from 'react';
import { Archive, FilePen, FilePlus, NotebookPen, Send } from 'lucide-react';
import { isPendingMemo, unansweredAsks, type HypothesisGraph, type Memo } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { NodeRefTag } from './NodeRefTag.tsx';
import { isDraftChord, isSubmitChord } from './keys.ts';
import { useNodeRefs } from './NodeRefContext.tsx';

/** Memos still waiting for an agent, newest first. */
export function listMemos(graph: HypothesisGraph): Memo[] {
  return Object.values(graph.memos ?? {}).filter(isPendingMemo).sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id, 'en', { numeric: true }),
  );
}

/**
 * The overview's inbox: the user writes a memo without choosing a node, and
 * an agent later turns it into nodes and removes it. Pending memos can be
 * withdrawn until then.
 */
export function MemoInbox({
  memos,
  onAdd,
  onWithdraw,
  formatTime,
}: {
  memos: readonly Memo[];
  /** Sends the memo and tells the agent, or with `draft` keeps it unsent. */
  onAdd?: (text: string, draft: boolean) => Promise<boolean>;
  onWithdraw?: (memoId: string) => Promise<boolean>;
  formatTime: (iso: string) => string;
}) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  // Which button sent the memo, so only that one spins while both wait.
  const [busy, setBusy] = useState<'draft' | 'send' | null>(null);
  // While a question is unanswered the agent waits for it, so a memo only joins the drafts.
  const waiting = unansweredAsks(useNodeRefs().graph) > 0;
  if (!onAdd && memos.length === 0) return null;

  const submit = (draft: boolean) => {
    if (!onAdd || busy || !text.trim()) return;
    setBusy(draft ? 'draft' : 'send');
    void onAdd(text.trim(), draft || waiting)
      .then((ok) => {
        if (ok) setText('');
      })
      .finally(() => setBusy(null));
  };

  return (
    <section className="memo-inbox" aria-label={t.memo.sectionTitle}>
      <h3 className="panel-eyebrow">
        <NotebookPen className="icon-xs" />
        {t.memo.sectionTitle}
      </h3>
      {onAdd && (
        <form
          className="objective-form"
          onSubmit={(e) => {
            e.preventDefault();
            submit(false);
          }}
          onKeyDown={(e) => {
            if (isDraftChord(e)) {
              e.preventDefault();
              submit(true);
            } else if (isSubmitChord(e)) {
              e.preventDefault();
              submit(false);
            }
          }}
        >
          <textarea
            className="objective-input"
            aria-label={t.memo.label}
            placeholder={t.memo.placeholder}
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="awaiting-banner-foot">
            <span className="submit-hint">{waiting ? t.memo.waitingHint : t.memo.submitHint}</span>
            <span className="dag-node-spacer" />
            {waiting ? (
              <button type="submit" className="awaiting-secondary" title={t.memo.waitingTitle} disabled={busy !== null || !text.trim()} aria-busy={busy !== null}>
                <FilePlus className="icon-xs" aria-hidden />
                {t.memo.addToDraft}
              </button>
            ) : (
              <span className="awaiting-submit-group">
                <button type="button" className="awaiting-secondary" title={t.memo.addToDraftHint} disabled={busy !== null || !text.trim()} aria-busy={busy === 'draft'} onClick={() => submit(true)}>
                  <FilePlus className="icon-xs" aria-hidden />
                  {t.memo.addToDraft}
                </button>
                <button type="submit" className="awaiting-resolve" title={t.memo.submitTitle} disabled={busy !== null || !text.trim()} aria-busy={busy === 'send'}>
                  <Send className="icon-xs" aria-hidden />
                  {t.memo.submit}
                </button>
              </span>
            )}
          </div>
        </form>
      )}
      {memos.length > 0 && (
        <>
          {/* The count sits on the pending list, so the tab's count reads as "waiting", not as a total. */}
          <h4 className="panel-eyebrow memo-subtitle">
            {t.memo.pendingTitle}
            <span className="needs-review-count">{memos.length}</span>
          </h4>
          <ol className="memo-list">
            {memos.map((memo) => (
              <MemoRow key={memo.id} memo={memo} formatTime={formatTime} {...(onWithdraw ? { onWithdraw } : {})} />
            ))}
          </ol>
          <p className="memo-hint">{t.memo.hint}</p>
        </>
      )}
    </section>
  );
}

function MemoRow({
  memo,
  onWithdraw,
  formatTime,
}: {
  memo: Memo;
  onWithdraw?: (memoId: string) => Promise<boolean>;
  formatTime: (iso: string) => string;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <li className="memo-row">
      <div className="memo-row-head">
        <span className="node-ref-tag variant-inline">{memo.id}</span>
        {memo.draft && <span className="draft-badge">
            <FilePen className="icon-xs" strokeWidth={2.5} aria-hidden />
            {t.memo.draftBadge}
          </span>}
        <time className="inspector-time" dateTime={memo.createdAt}>
          {formatTime(memo.createdAt)}
        </time>
        <span className="dag-node-spacer" />
        {onWithdraw && (
          <button
            type="button"
            className="awaiting-secondary"
            disabled={busy}
            aria-busy={busy}
            onClick={() => {
              setBusy(true);
              void onWithdraw(memo.id).finally(() => setBusy(false));
            }}
          >
            {memo.draft ? t.drafts.discard : t.memo.withdraw}
          </button>
        )}
      </div>
      <MarkdownSummary text={memo.text} placement="left" className="memo-text" />
    </li>
  );
}

/** Archived memos an agent attached to `nodeId`, oldest first. */
export function listArchivedMemos(graph: HypothesisGraph, nodeId: string): Memo[] {
  return Object.values(graph.memos ?? {})
    .filter((m) => m.resolution?.nodeIds.includes(nodeId))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The user's memos archived on a node, shown like closed comments: what was written and what the agent did with it. */
export function ArchivedMemos({ memos, formatTime }: { memos: readonly Memo[]; formatTime: (iso: string) => string }) {
  const { t } = useI18n();
  if (memos.length === 0) return null;
  return (
    <section className="inspector-section memo-archive" aria-label={t.memo.archiveTitle}>
      <div className="section-header">
        <span className="section-title">
          <NotebookPen className="icon-xs" />
          {`${t.memo.archiveTitle} (${memos.length})`}
        </span>
      </div>
      <ol className="memo-list">
        {memos.map((memo) => (
          <li key={memo.id} className="memo-row is-archived">
            <div className="memo-row-head">
              <span className="node-ref-tag variant-inline">{memo.id}</span>
              <time className="inspector-time" dateTime={memo.createdAt}>
                {formatTime(memo.createdAt)}
              </time>
            </div>
            <MarkdownSummary text={memo.text} placement="left" className="memo-text" />
            {memo.resolution?.note && <p className="memo-note">{t.memo.archivedNote(memo.resolution.note)}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Every archived memo, most recently applied first. */
export function listAllArchivedMemos(graph: HypothesisGraph): Memo[] {
  return Object.values(graph.memos ?? {})
    .filter((m) => m.resolution !== undefined)
    .sort((a, b) => b.resolution!.resolvedAt.localeCompare(a.resolution!.resolvedAt) || b.id.localeCompare(a.id, 'en', { numeric: true }));
}

/** The memo tab's archive: each applied memo with the nodes it went into and the agent's note. */
export function MemoArchive({ memos, formatTime }: { memos: readonly Memo[]; formatTime: (iso: string) => string }) {
  const { t } = useI18n();
  return (
    <section className="memo-inbox" aria-label={t.memo.archiveTitle}>
      <h3 className="panel-eyebrow">
        <Archive className="icon-xs" />
        {t.memo.archiveTitle}
        {memos.length > 0 && <span className="needs-review-count">{memos.length}</span>}
      </h3>
      {memos.length === 0 ? (
        <p className="memo-hint">{t.memo.archiveEmpty}</p>
      ) : (
        <ol className="memo-list">
          {memos.map((memo) => (
            <li key={memo.id} className="memo-row is-archived">
              <div className="memo-row-head">
                <span className="node-ref-tag variant-inline">{memo.id}</span>
                <time className="inspector-time" dateTime={memo.createdAt}>
                  {formatTime(memo.createdAt)}
                </time>
              </div>
              <MarkdownSummary text={memo.text} placement="left" className="memo-text" />
              {memo.resolution!.nodeIds.length > 0 && (
                <div className="memo-targets">
                  <span className="memo-note">{t.memo.appliedTo}</span>
                  {memo.resolution!.nodeIds.map((id) => (
                    <NodeRefTag key={id} id={id} placement="left" />
                  ))}
                </div>
              )}
              {memo.resolution!.note && <p className="memo-note">{t.memo.archivedNote(memo.resolution!.note)}</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
