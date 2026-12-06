import { useEffect, useId, useRef, useState } from 'react';
import { Send, Trash2 } from 'lucide-react';
import { isPendingMemo, type HypothesisGraph } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { IconButton } from './IconButton.tsx';
import { isImeKey } from './keys.ts';

type DraftItem = { key: string; tag?: string; title: string; text: string; nodeId?: string; memoId?: string };

function listDrafts(graph: HypothesisGraph, memoLabel: string): DraftItem[] {
  const items: DraftItem[] = [];
  for (const node of Object.values(graph.nodes)) {
    if (node.awaitingAgent?.draft) {
      items.push({ key: `n:${node.id}`, tag: node.id, title: node.title, text: node.awaitingAgent.ask, nodeId: node.id });
    }
  }
  for (const memo of Object.values(graph.memos ?? {})) {
    if (isPendingMemo(memo) && memo.draft) items.push({ key: `m:${memo.id}`, title: memoLabel, text: memo.text, memoId: memo.id });
  }
  return items;
}

/**
 * The user's unsent requests and memos behind one header button, sent
 * together like a pending code review. Hidden while there is nothing unsent.
 */
export function DraftTray({
  graph,
  onSend,
  onDiscardRequest,
  onDiscardMemo,
  onSelectNode,
}: {
  graph: HypothesisGraph;
  onSend: () => Promise<boolean>;
  onDiscardRequest: (nodeId: string) => Promise<boolean>;
  onDiscardMemo: (memoId: string) => Promise<boolean>;
  onSelectNode: (nodeId: string) => void;
}) {
  const { t, content } = useI18n();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const items = listDrafts(graph, t.drafts.memo);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isImeKey(e)) setOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !ref.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open]);

  if (items.length === 0) return null;
  const run = (action: () => Promise<boolean>) => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };
  return (
    <div ref={ref} className="header-inbox draft-tray">
      <IconButton
        className="header-icon-btn"
        label={t.drafts.button(items.length)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <Send />
        <span className="header-inbox-badge draft-tray-badge" aria-hidden>
          {items.length}
        </span>
      </IconButton>
      {open && (
        <div id={popoverId} className="header-inbox-popover" role="dialog" aria-modal="false" aria-label={t.drafts.title}>
          <div className="header-inbox-head">
            <span className="header-inbox-heading">{t.drafts.title}</span>
          </div>
          <p className="draft-tray-hint">{t.drafts.hint}</p>
          <ul className="draft-tray-list">
            {items.map((item) => (
              <li key={item.key} className="draft-tray-row">
                <button
                  type="button"
                  className="draft-tray-open"
                  disabled={!item.nodeId}
                  onClick={() => {
                    if (!item.nodeId) return;
                    onSelectNode(item.nodeId);
                    setOpen(false);
                  }}
                >
                  <span className="draft-tray-row-head">
                    {item.tag && <span className="node-ref-tag variant-inline">{item.tag}</span>}
                    <span className="draft-tray-title">{content(item.title)}</span>
                  </span>
                  <span className="draft-tray-text">{item.text}</span>
                </button>
                <IconButton
                  className="draft-tray-discard"
                  label={t.drafts.discard}
                  disabled={busy}
                  onClick={() => run(() => (item.nodeId ? onDiscardRequest(item.nodeId) : onDiscardMemo(item.memoId!)))}
                >
                  <Trash2 />
                </IconButton>
              </li>
            ))}
          </ul>
          <div className="draft-tray-foot">
            <button type="button" className="awaiting-resolve" disabled={busy} onClick={() => run(onSend)}>
              <Send size={12} aria-hidden />
              {t.drafts.sendAll(items.length)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
