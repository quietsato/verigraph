import { useCallback, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Send, Trash2 } from 'lucide-react';
import { isPendingMemo, pickedOptions, type HumanResponseOutcome, type HypothesisGraph } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { IconButton } from './IconButton.tsx';
import { useDismiss } from './keys.ts';
import { isPokeable, sendToAgents } from './InvestigationRow.tsx';
import type { InvestigationSummary } from '../domain/workspace.ts';
import { isCompactNow } from '../layout/compact.ts';
import { recordUiUse } from '../sse/http.ts';
import { showToast } from './CopyIdsMenu.tsx';
import type { Messages } from '../i18n/messages.ts';

const NOTIFY_KEY = 'verigraph.notifyAfterSend';

function storedNotify(): boolean {
  try {
    // On unless the user turned it off.
    return localStorage.getItem(NOTIFY_KEY) !== '0';
  } catch {
    return true;
  }
}

type DraftItem = { key: string; tag?: string; title: string; text: string; nodeId?: string; memoId?: string; answer?: true };

function listDrafts(graph: HypothesisGraph, memoLabel: string, outcomeLabel: Record<HumanResponseOutcome, string>): DraftItem[] {
  const items: DraftItem[] = [];
  for (const node of Object.values(graph.nodes)) {
    if (node.awaitingAgent?.draft) {
      items.push({ key: `n:${node.id}`, tag: node.id, title: node.title, text: node.awaitingAgent.ask, nodeId: node.id });
    }
  }
  for (const node of Object.values(graph.nodes)) {
    const response = node.awaitingHuman?.response;
    if (response?.draft) {
      const text = response.text || pickedOptions(response).join(', ') || outcomeLabel[response.outcome];
      items.push({ key: `a:${node.id}`, tag: node.id, title: node.title, text, nodeId: node.id, answer: true });
    }
  }
  for (const memo of Object.values(graph.memos ?? {})) {
    if (isPendingMemo(memo) && memo.draft) items.push({ key: `m:${memo.id}`, title: memoLabel, text: memo.text, memoId: memo.id });
  }
  return items;
}

type DraftHandlers = {
  /** The investigation the drafts belong to; its agents can be told after sending. */
  investigation?: InvestigationSummary | undefined;
  onSend: () => Promise<boolean>;
  onDiscardRequest: (nodeId: string) => Promise<boolean>;
  onDiscardResponse: (nodeId: string) => Promise<boolean>;
  onDiscardMemo: (memoId: string) => Promise<boolean>;
  onSelectNode: (nodeId: string) => void;
};

/** Sends every draft, tells the agents when asked to, and counts where the send came from for the KPI panel. */
async function sendAll(investigation: InvestigationSummary | undefined, onSend: () => Promise<boolean>, notify: boolean, t: Messages, fromBar: boolean): Promise<boolean> {
  const sent = await onSend();
  if (!sent) return false;
  const scope = investigation ? { projectId: investigation.projectId, investigationId: investigation.id } : null;
  recordUiUse(scope, 'draft-bar', 'open');
  if (fromBar) recordUiUse(scope, 'draft-bar', 'use');
  // A refused page (another machine not logged in) is left to the poke button, which asks for the password.
  if (notify && investigation && isPokeable(investigation) && (await sendToAgents(investigation, t, { question: undefined })) === 'password') showToast(t.awaitingHuman.sentNotTold, 'unsent');
  return true;
}

/** The list and the send footer, shared by the header popover and the canvas panel. */
/** The send button's key in `busy`; item keys are never empty. */
const SEND = '';

function DraftBody({ items, investigation, onSend, onDiscardRequest, onDiscardResponse, onDiscardMemo, onSelectNode, afterSelect }: DraftHandlers & { items: DraftItem[]; afterSelect?: () => void }) {
  const { t, content } = useI18n();
  // The key of the button that started the request: every button waits, only that one spins.
  const [busy, setBusy] = useState<string | null>(null);
  const [notify, setNotify] = useState(storedNotify);
  const run = (key: string, action: () => Promise<boolean>) => {
    setBusy(key);
    void action().finally(() => setBusy(null));
  };
  return (
    <>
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
              afterSelect?.();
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
            disabled={busy !== null}
            aria-busy={busy === item.key}
            onClick={() => run(item.key, () => (item.answer ? onDiscardResponse(item.nodeId!) : item.nodeId ? onDiscardRequest(item.nodeId) : onDiscardMemo(item.memoId!)))}
          >
            <Trash2 />
          </IconButton>
        </li>
      ))}
    </ul>
    <div className="draft-tray-foot">
      {investigation && isPokeable(investigation) && (
        <label className="draft-tray-notify">
          <input
            type="checkbox"
            checked={notify}
            onChange={(e) => {
              setNotify(e.target.checked);
              try {
                localStorage.setItem(NOTIFY_KEY, e.target.checked ? '1' : '0');
              } catch {
                // The choice only lasts until the page closes.
              }
            }}
          />
          {t.drafts.notifyAfterSend}
        </label>
      )}
      <button
        type="button"
        className="awaiting-resolve"
        disabled={busy !== null}
        aria-busy={busy === SEND}
        onClick={() =>
          run(SEND, () => sendAll(investigation, onSend, notify, t, false))
        }
      >
        <Send size={12} aria-hidden />
        {t.drafts.sendAll(items.length)}
      </button>
    </div>
    </>
  );
}

/**
 * The user's unsent requests and memos behind one header button, sent
 * together like a pending code review. Hidden while there is nothing unsent.
 */
export function DraftTray({ graph, ...handlers }: { graph: HypothesisGraph } & DraftHandlers) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const close = useCallback(() => setOpen(false), []);
  const items = listDrafts(graph, t.drafts.memo, t.awaitingHuman.outcome);

  useDismiss(ref, close, { enabled: open });

  if (items.length === 0) return null;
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
            <span className="header-inbox-heading">
              <Send className="icon-xs" aria-hidden />
              {t.drafts.title}
            </span>
          </div>
          <p className="draft-tray-hint">{t.drafts.hint}</p>
          <DraftBody items={items} {...handlers} afterSelect={close} />
        </div>
      )}
    </div>
  );
}

/**
 * The same unsent drafts floating over the canvas, next to the open questions,
 * so they are in view without opening the header menu.
 */
export function CanvasDrafts({ graph, ...handlers }: { graph: HypothesisGraph } & DraftHandlers) {
  const { t } = useI18n();
  // Starts folded on a phone, as the open questions do, so the graph stays visible.
  const [collapsed, setCollapsed] = useState(isCompactNow);
  const items = listDrafts(graph, t.drafts.memo, t.awaitingHuman.outcome);
  if (items.length === 0) return null;
  const toggle = collapsed ? t.awaitingHuman.asksExpand : t.awaitingHuman.asksCollapse;
  return (
    <section className="canvas-asks canvas-drafts" aria-label={`${t.drafts.title} (${items.length})`}>
      <h3 className="canvas-asks-head">
        <Send className="icon-xs" aria-hidden="true" />
        <span className="canvas-asks-head-text">
          {t.drafts.title}
          <span className="needs-review-count">{items.length}</span>
        </span>
        <IconButton className="icon-btn" aria-expanded={!collapsed} label={toggle} onClick={() => setCollapsed((c) => !c)}>
          {collapsed ? <ChevronDown className="icon-xs" /> : <ChevronUp className="icon-xs" />}
        </IconButton>
      </h3>
      {!collapsed && (
        <>
          <p className="draft-tray-hint">{t.drafts.hint}</p>
          <DraftBody items={items} {...handlers} />
        </>
      )}
    </section>
  );
}

/**
 * The count and Send all pinned to the top of the side panel, so drafts written
 * in the node details go out from where they were written, on a phone too.
 */
export function DraftBar({ graph, investigation, onSend }: { graph: HypothesisGraph } & Pick<DraftHandlers, 'investigation' | 'onSend'>) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const items = listDrafts(graph, t.drafts.memo, t.awaitingHuman.outcome);
  if (items.length === 0) return null;
  return (
    <div className="draft-bar" role="region" aria-label={t.drafts.title}>
      <Send className="icon-xs" aria-hidden />
      <span className="draft-bar-text">{t.drafts.button(items.length)}</span>
      <button
        type="button"
        className="awaiting-resolve"
        disabled={busy}
        aria-busy={busy}
        onClick={() => {
          setBusy(true);
          void sendAll(investigation, onSend, storedNotify(), t, true).finally(() => setBusy(false));
        }}
      >
        <Send size={12} aria-hidden />
        {t.drafts.sendAll(items.length)}
      </button>
    </div>
  );
}
