import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Archive, FilePen, FilePlus, NotebookPen, Send, X } from 'lucide-react';
import { isPendingMemo, unansweredAsks, type GraphNode, type HypothesisGraph, type Memo } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { NodeRefTag } from './NodeRefTag.tsx';
import { IconButton } from './IconButton.tsx';
import { isDraftChord, isImeKey, isSubmitChord } from './keys.ts';
import { useNodeRefs } from './NodeRefContext.tsx';
import { KIND_META } from './presentation.ts';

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
  onMention,
  formatTime,
}: {
  memos: readonly Memo[];
  /** Sends the memo and tells the agent, or with `draft` keeps it unsent. */
  onAdd?: (text: string, draft: boolean) => Promise<boolean>;
  onWithdraw?: (memoId: string) => Promise<boolean>;
  onMention?: (action: 'open' | 'use') => void;
  formatTime: (iso: string) => string;
}) {
  const { t } = useI18n();
  if (!onAdd && memos.length === 0) return null;

  return (
    <section className="memo-inbox" aria-label={t.memo.sectionTitle}>
      <h3 className="panel-eyebrow">
        <NotebookPen className="icon-xs" />
        {t.memo.sectionTitle}
      </h3>
      {onAdd && <MemoComposer onAdd={onAdd} {...(onMention ? { onMention } : {})} />}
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

/**
 * The memo form: Send tells the agent, Add to draft keeps it unsent. While a question waits for an
 * answer, the agent waits for it, so a memo only joins the drafts. Pass `text` and `onTextChange` to
 * keep unsent text outside, e.g. while a popover holding the form is closed.
 */
export function MemoComposer({
  onAdd,
  text: outerText,
  onTextChange,
  onSent,
  onMention,
  autoFocus,
}: {
  onAdd: (text: string, draft: boolean) => Promise<boolean>;
  text?: string;
  onTextChange?: (text: string) => void;
  /** After the memo was written, sent or as a draft. */
  onSent?: (draft: boolean) => void;
  /** `open` when typing `@` shows the node list, `use` when a node is picked from it. */
  onMention?: (action: 'open' | 'use') => void;
  /** A number refocuses whenever it changes, keeping the form and an unfinished send as they are. */
  autoFocus?: boolean | number;
}) {
  const { t } = useI18n();
  const [innerText, setInnerText] = useState('');
  const text = outerText ?? innerText;
  const setText = onTextChange ?? setInnerText;
  // Which button sent the memo, so only that one spins while both wait.
  const [busy, setBusy] = useState<'draft' | 'send' | null>(null);
  // While a question is unanswered the agent waits for it, so a memo only joins the drafts.
  const { graph } = useNodeRefs();
  const waiting = unansweredAsks(graph) > 0;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The `@` before the caret, its node list, and the `@` whose list Escape closed.
  const [caret, setCaret] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const shownFor = useRef<number | null>(null);
  const listId = useId();
  const mention = caret === null ? null : mentionAt(text, caret);
  const candidates = mention && mention.start !== dismissed ? mentionCandidates(Object.values(graph.nodes), mention.query) : [];
  const listOpen = candidates.length > 0;
  const current = Math.min(active, candidates.length - 1);
  // Counted once per `@`, however many letters follow it; leaving the `@` also forgets that Escape closed it.
  useEffect(() => {
    if (!mention) {
      if (caret !== null) {
        shownFor.current = null;
        setDismissed(null);
      }
    } else if (listOpen && shownFor.current !== mention.start) {
      shownFor.current = mention.start;
      onMention?.('open');
    }
  });

  const pick = (id: string) => {
    const input = inputRef.current;
    if (!mention || caret === null || !input) return;
    const at = mention.start + id.length + 1;
    setText(`${text.slice(0, mention.start)}${id} ${text.slice(caret)}`);
    setCaret(at);
    onMention?.('use');
    requestAnimationFrame(() => input.setSelectionRange(at, at));
  };
  // Focus with the caret after the text, so a prefilled node id is followed by what the user types.
  useEffect(() => {
    const input = inputRef.current;
    if (!autoFocus || !input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [autoFocus]);

  const submit = (draft: boolean) => {
    if (busy || !text.trim()) return;
    setBusy(draft ? 'draft' : 'send');
    void onAdd(text.trim(), draft || waiting)
      .then((ok) => {
        if (!ok) return;
        setText('');
        onSent?.(draft || waiting);
      })
      .finally(() => setBusy(null));
  };

  return (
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
        ref={inputRef}
        value={text}
        aria-autocomplete="list"
        aria-controls={listOpen ? listId : undefined}
        aria-activedescendant={listOpen ? `${listId}-${current}` : undefined}
        onChange={(e) => {
          setText(e.target.value);
          setCaret(e.target.selectionStart);
          setActive(0);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onBlur={() => setCaret(null)}
        onKeyDown={(e) => {
          if (!listOpen || !mention || isImeKey(e)) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((current + (e.key === 'ArrowDown' ? 1 : candidates.length - 1)) % candidates.length);
          } else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
            e.preventDefault();
            pick(candidates[current]!.id);
          } else if (e.key === 'Escape') {
            // Closes the list only: the popover holding the form skips a prevented Escape.
            e.preventDefault();
            setDismissed(mention.start);
          }
        }}
      />
      {listOpen && (
        <ul id={listId} className="mention-list" role="listbox" aria-label={t.memo.mentionList}>
          {candidates.map((node, i) => {
            const Icon = KIND_META[node.kind].icon;
            return (
              <li
                key={node.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === current}
                ref={i === current ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                className={i === current ? 'mention-option is-active' : 'mention-option'}
                // On mousedown, so the textarea keeps focus and its caret.
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (e.button === 0) pick(node.id);
                }}
              >
                <Icon className="icon-xs" aria-hidden />
                <span className="mention-id">{node.id}</span>
                <span className="mention-title" title={node.title}>{node.title}</span>
              </li>
            );
          })}
        </ul>
      )}
      {/* Keep focus in the textarea, or the list closing on blur moves the buttons out from under the click. */}
      <div className="awaiting-banner-foot" onMouseDown={listOpen ? (e) => e.preventDefault() : undefined}>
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
  );
}

/** The `@` right before `caret` and what follows it, when it starts a word. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const m = /(?:^|\s)[@＠]([^\s@＠]*)$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[1]!.length - 1, query: m[1]! } : null;
}

/** Nodes whose id starts with `query`, then those whose title contains it. */
export function mentionCandidates(nodes: readonly GraphNode[], query: string, limit = 8): GraphNode[] {
  const q = query.toLowerCase();
  const byId = nodes.filter((n) => n.id.toLowerCase().startsWith(q)).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  const byTitle = q ? nodes.filter((n) => !n.id.toLowerCase().startsWith(q) && n.title.toLowerCase().includes(q)) : [];
  return [...byId, ...byTitle].slice(0, limit);
}

/** What takes keys before the canvas: a modal or an open menu. */
export const OVERLAY_SELECTOR = 'dialog:modal, [aria-modal="true"], [role="menu"]:popover-open';

/** `text` mentioning `nodeId`: the id alone when empty, appended when the text does not name it yet. */
export function withNodeId(text: string, nodeId: string): string {
  if (!text.trim()) return `${nodeId} `;
  // A preceding `/` makes it another investigation's node, as in project/investigation/H3.
  const id = nodeId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w/-])${id}(?![\\w-])`).test(text) ? text : `${text.trimEnd()} ${nodeId} `;
}

/**
 * The canvas's memo form, over the graph. It stays open while the user clicks around the graph and
 * closes only on Escape or its close button; the parent keeps unsent text while it is closed.
 */
export function QuickMemoPopover({
  popoverRef,
  open,
  openCount,
  onClose,
  ...composer
}: {
  popoverRef: RefObject<HTMLDivElement | null>;
  open: boolean;
  /** Bumped on every open, so the form takes focus again even when it was already open. */
  openCount: number;
  onClose: () => void;
  onAdd: (text: string, draft: boolean) => Promise<boolean>;
  text: string;
  onTextChange: (text: string) => void;
  onSent: (draft: boolean) => void;
  onMention?: (action: 'open' | 'use') => void;
}) {
  const { t } = useI18n();
  // A manual popover has no light dismiss, and Escape must work while focus is on the graph.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // Escape closes whatever sits on top first: a menu, a modal, or the form's own IME conversion.
      if (e.key !== 'Escape' || isImeKey(e) || e.defaultPrevented || document.querySelector(OVERLAY_SELECTOR)) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  // Keep the form above the bottom of the canvas it sits in, so it leaves the narrow layout's tab bar uncovered and
  // stays there when the `@` node list makes it taller.
  useEffect(() => {
    const menu = popoverRef.current;
    if (!open || !menu) return;
    const observer = new ResizeObserver(() => {
      const rect = menu.getBoundingClientRect();
      const { innerHeight } = menu.ownerDocument.defaultView ?? window;
      const bottom = Math.min(innerHeight, menu.parentElement?.getBoundingClientRect().bottom ?? innerHeight) - 8;
      if (rect.bottom > bottom) menu.style.top = `${Math.max(8, bottom - rect.height)}px`;
    });
    observer.observe(menu);
    return () => observer.disconnect();
  }, [open, popoverRef]);
  return (
    <div
      ref={popoverRef}
      className="ws-inv-menu quick-memo"
      role="dialog"
      aria-label={t.memo.label}
      popover="manual"
    >
      {open && (
        <>
          <div className="quick-memo-head">
            <NotebookPen className="icon-xs" aria-hidden />
            <span className="quick-memo-title">{t.memo.label}</span>
            <span className="dag-node-spacer" />
            <IconButton className="icon-btn" label={t.memo.quickClose} onClick={onClose}>
              <X />
            </IconButton>
          </div>
          <MemoComposer {...composer} autoFocus={openCount} />
        </>
      )}
    </div>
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
