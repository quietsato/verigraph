import { useState } from 'react';
import { NotebookPen, Send } from 'lucide-react';
import type { HypothesisGraph, Memo } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { isSubmitChord } from './ObjectiveEditor.tsx';

/** Memos still waiting for an agent, newest first. */
export function listMemos(graph: HypothesisGraph): Memo[] {
  return Object.values(graph.memos ?? {}).sort(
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
  onAdd?: (text: string) => Promise<boolean>;
  onWithdraw?: (memoId: string) => Promise<boolean>;
  formatTime: (iso: string) => string;
}) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  if (!onAdd && memos.length === 0) return null;

  const submit = () => {
    if (!onAdd || busy || !text.trim()) return;
    setBusy(true);
    void onAdd(text.trim())
      .then((ok) => {
        if (ok) setText('');
      })
      .finally(() => setBusy(false));
  };

  return (
    <section className="memo-inbox" aria-label={t.memo.sectionTitle}>
      <h3 className="panel-eyebrow">
        <NotebookPen className="icon-xs" />
        {t.memo.sectionTitle}
        {memos.length > 0 && <span className="needs-review-count">{memos.length}</span>}
      </h3>
      {onAdd && (
        <form
          className="objective-form"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          onKeyDown={(e) => {
            if (isSubmitChord(e)) {
              e.preventDefault();
              submit();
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
            <span className="submit-hint">{t.submitHint}</span>
            <span className="dag-node-spacer" />
            <button type="submit" className="awaiting-resolve" disabled={busy || !text.trim()}>
              <Send size={12} aria-hidden />
              {t.memo.submit}
            </button>
          </div>
        </form>
      )}
      {memos.length > 0 && (
        <>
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
        <time className="inspector-time" dateTime={memo.createdAt}>
          {formatTime(memo.createdAt)}
        </time>
        <span className="dag-node-spacer" />
        {onWithdraw && (
          <button
            type="button"
            className="awaiting-secondary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onWithdraw(memo.id).finally(() => setBusy(false));
            }}
          >
            {t.memo.withdraw}
          </button>
        )}
      </div>
      <MarkdownSummary text={memo.text} placement="left" className="memo-text" />
    </li>
  );
}
