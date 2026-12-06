import { useId, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { Archive, ArchiveRestore, BellRing, Bot, CircleCheck, Ellipsis, MessageCircleQuestion, Pencil, Pin, PinOff, Plus, RotateCcw } from 'lucide-react';
import { canSend, type HerdrAgentStatus, type InvestigationStatus, type InvestigationSummary, type LinkableAgent, type PokeResult } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import type { Messages } from '../i18n/messages.ts';
import { postJson, requestJson } from '../sse/http.ts';
import { agentViewPasswordHeaders, workspacePaths } from '../sse/protocol.ts';
import { agentAuthRefusal, forgetPassword, rememberPassword, storedPassword } from '../sse/agentAuth.ts';
import { AgentPicker } from './AgentPicker.tsx';
import { CopyIdsMenuItems, openMenuAt, showToast } from './CopyIdsMenu.tsx';
import { primaryAgent } from './HerdrAgentBadge.tsx';
import { InlineForm } from './InlineForm.tsx';
import { InlineRenameForm } from './InlineRenameForm.tsx';

/** A menu item's click: closes the popover menu, then acts. */
export const closeMenuThen = (menuRef: RefObject<HTMLDivElement | null>, action: () => void) => () => {
  menuRef.current?.hidePopover();
  action();
};

/** What a row can do to its investigation: open it, and everything its menu offers. */
export interface InvestigationHandlers {
  pinned: boolean;
  onTogglePin: () => void;
  onSelect: () => void;
  /** Opens an investigation this one waits on, given as `project/investigation`. */
  onOpenWaitTarget: (ref: string) => void;
  onStatus: (status: InvestigationStatus) => void;
  onRename: (title: string) => Promise<void>;
  /** herdr agents no investigation has; absent without herdr, which hides the link items. */
  linkableAgents: readonly LinkableAgent[] | undefined;
  onAssign: (conversationId: string | null) => void;
}

/**
 * What the waiting lists and the tree rows share: the rename and question forms that take the row's place,
 * and the menu behind right-click and ⋯.
 */
export function useInvestigationRow(investigation: InvestigationSummary, title: string, handlers: InvestigationHandlers) {
  const { t } = useI18n();
  const [renaming, setRenaming] = useState(false);
  const agentSend = useAgentSend(investigation);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  /** Opens the menu at (x, y): under the ⋯ button, or at the pointer on right-click. */
  const openMenu = (x: number, y: number) => {
    if (menuRef.current) openMenuAt(menuRef.current, x, y);
  };

  const form = renaming ? (
    <InlineRenameForm
      initialValue={title}
      label={t.rename.investigationInput}
      maxLength={120}
      onCancel={() => setRenaming(false)}
      onSubmit={async (nextTitle) => {
        // Failures surface in the sidebar error banner.
        await handlers.onRename(nextTitle);
        setRenaming(false);
        return true;
      }}
    />
  ) : (
    agentSend.form
  );

  return {
    form,
    startRename: () => setRenaming(true),
    poke: agentSend.poke,
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      openMenu(e.clientX, e.clientY);
    },
    moreButton: (className: string) => (
      <button
        type="button"
        className={className}
        aria-label={t.workspace.moreActions(title)}
        title={t.workspace.moreActions(title)}
        aria-haspopup="menu"
        aria-controls={menuId}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          openMenu(r.left, r.bottom + 2);
        }}
      >
        <Ellipsis className="icon-xs" />
      </button>
    ),
    menu: (
      <InvestigationMenu
        menuRef={menuRef}
        menuId={menuId}
        investigation={investigation}
        pinned={handlers.pinned}
        onTogglePin={handlers.onTogglePin}
        onStartRename={() => setRenaming(true)}
        onStartAsk={agentSend.startAsk}
        onPoke={agentSend.poke}
        onStatus={handlers.onStatus}
        linkableAgents={handlers.linkableAgents}
        onAssign={handlers.onAssign}
      />
    ),
  };
}

function showError(error: unknown) {
  showToast(error instanceof Error ? error.message : String(error), 'error');
}

type SendOutcome = 'sent' | 'password' | 'failed';

/**
 * Tells the agents whose turn it is to read the graph, then toasts how many got it. A `question` is saved as
 * a memo first; null only checks that this page may send, which the question form does before it opens.
 * Another machine sends the agent view password, kept for the tab once the server accepts it; without a
 * right one the outcome is 'password'. Sending is checked before the memo, so a refused page saves none.
 */
async function sendToAgents(investigation: InvestigationSummary, t: Messages, question: string | null | undefined, password: string | undefined): Promise<SendOutcome> {
  const path = workspacePaths.poke(investigation.projectId, investigation.id);
  const headers = agentViewPasswordHeaders(password);
  try {
    if (question !== undefined) await requestJson(path, { cache: 'no-store', headers: { Accept: 'application/json', ...headers } });
    rememberPassword(password);
    if (question === null) return 'sent';
    if (question !== undefined) {
      await postJson(workspacePaths.graph(investigation.projectId, investigation.id, '/memos'), { text: t.herdr.askMemo(question) });
    }
    const r = await postJson<PokeResult>(path, undefined, headers);
    const message = question !== undefined ? t.herdr.asked : t.herdr.poked;
    showToast(message(r.sent.length, r.skipped.map((s) => t.herdr.status[s.reason as HerdrAgentStatus] ?? s.reason)), r.sent.length > 0 ? 'sent' : 'unsent');
    return 'sent';
  } catch (error) {
    const refusal = agentAuthRefusal(error);
    switch (refusal?.kind) {
      case 'password':
        forgetPassword();
        if (password !== undefined) showToast(t.herdr.sendWrongPassword, 'error');
        return 'password';
      case 'locked':
        showToast(t.agentScreen.locked(refusal.retryAfterSec), 'error');
        return 'failed';
      case 'disabled':
        showToast(t.herdr.sendLocalOnly, 'error');
        return 'failed';
      default:
        showError(error);
        return 'failed';
    }
  }
}

/** The row's question form, or its password form when another machine has to send the password first. */
function useAgentSend(investigation: InvestigationSummary) {
  const { t } = useI18n();
  // The question being written, null while the form is closed; kept when the password form cancels back to it.
  const [draft, setDraft] = useState<string | null>(null);
  // What waits for the password: a question, null to open the question form, undefined for a plain poke.
  // Each try remounts an empty field.
  const [awaitingPassword, setAwaitingPassword] = useState<{ question: string | null | undefined; tries: number } | null>(null);

  const send = async (question: string | null | undefined, password = storedPassword()): Promise<boolean> => {
    const outcome = await sendToAgents(investigation, t, question, password);
    if (outcome === 'password') {
      setDraft(null);
      setAwaitingPassword((prev) => ({ question, tries: (prev?.tries ?? 0) + 1 }));
    } else if (outcome === 'sent') {
      setAwaitingPassword(null);
      setDraft(question === null ? '' : null);
    }
    return outcome === 'sent';
  };

  const form = awaitingPassword ? (
    <InlineForm
      key={`password-${awaitingPassword.tries}`}
      type="password"
      label={t.herdr.sendPassword}
      placeholder={t.agentScreen.passwordLabel}
      submitLabel={t.herdr.sendPasswordSubmit}
      invalid={awaitingPassword.tries > 1}
      onCancel={() => {
        setAwaitingPassword(null);
        if (typeof awaitingPassword.question === 'string') setDraft(awaitingPassword.question);
      }}
      onSubmit={(password) => send(awaitingPassword.question, password)}
    />
  ) : draft !== null ? (
    <InlineForm
      key="ask"
      label={t.herdr.askInput}
      placeholder={t.herdr.askPlaceholder}
      submitLabel={t.herdr.askSubmit}
      maxLength={2000}
      initialValue={draft}
      onCancel={() => setDraft(null)}
      onSubmit={(question) => send(question)}
    />
  ) : null;

  return { form, startAsk: () => void send(null), poke: () => void send(undefined) };
}

/** An idle agent whose turn it is, or the assignee even with nothing new, on a herdr server the user lets Verigraph send to. */
export function isPokeable(investigation: InvestigationSummary): boolean {
  return (investigation.turnAgents?.some(canSend) ?? false) || (investigation.agents?.some((agent) => agent.send) ?? false);
}

/** The menu's notify item as a button of its own, with its password form in its place while one is needed. */
export function PokeButton({ investigation, className }: { investigation: InvestigationSummary; className: string }) {
  const { t } = useI18n();
  const agentSend = useAgentSend(investigation);
  if (agentSend.form) return agentSend.form;
  if (!isPokeable(investigation)) return null;
  return (
    <button type="button" className={className} aria-label={t.herdr.poke} title={t.herdr.poke} onClick={agentSend.poke}>
      <BellRing className="icon-xs" aria-hidden />
    </button>
  );
}

/** Right-click and ⋯ menu of an investigation, shared by the tree rows and the waiting lists above them. */
function InvestigationMenu({
  menuRef,
  menuId,
  investigation,
  pinned,
  onTogglePin,
  onStartRename,
  onStartAsk,
  onPoke,
  onStatus,
  linkableAgents,
  onAssign,
}: {
  menuRef: RefObject<HTMLDivElement | null>;
  menuId: string;
  investigation: InvestigationSummary;
  pinned: boolean;
  onTogglePin: () => void;
  onStartRename: () => void;
  onStartAsk: () => void;
  onPoke: () => void;
  onStatus: (status: InvestigationStatus) => void;
  linkableAgents: readonly LinkableAgent[] | undefined;
  onAssign: (conversationId: string | null) => void;
}) {
  const { t } = useI18n();
  const pokeable = isPokeable(investigation);
  const archived = investigation.status === 'archived';
  const resolved = investigation.status === 'resolved';
  const toggleLabel = t.workspace.changeStatus(t.workspace.status[resolved ? 'active' : 'resolved']);
  const archiveLabel = archived ? t.workspace.unarchive : t.workspace.archive;
  const runAndClose = (action: () => void) => closeMenuThen(menuRef, action);
  // Where the agent picker opens, at the menu's own corner, and whether on the start form; null while it is closed.
  const [pickerAt, setPickerAt] = useState<{ x: number; y: number; launch: boolean } | null>(null);
  const openPicker = (launch: boolean) => () => {
    const r = menuRef.current?.getBoundingClientRect();
    menuRef.current?.hidePopover();
    if (r) setPickerAt({ x: r.left, y: r.top, launch });
  };
  const assigneeName = investigation.assignee ? primaryAgent(investigation.agents ?? [])?.name : undefined;
  return (
    <>
      <div ref={menuRef} id={menuId} className="ws-inv-menu" role="menu" popover="auto">
        {!archived && (
          <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onTogglePin)}>
            {pinned ? <PinOff className="icon-xs" aria-hidden /> : <Pin className="icon-xs" aria-hidden />}
            {pinned ? t.workspace.unpinInvestigation : t.workspace.pinInvestigation}
          </button>
        )}
        {pokeable && (
          <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onPoke)}>
            <BellRing className="icon-xs" aria-hidden />
            {t.herdr.poke}
          </button>
        )}
        {investigation.agents?.some((agent) => agent.send) && (
          <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onStartAsk)}>
            <MessageCircleQuestion className="icon-xs" aria-hidden />
            {t.herdr.ask}
          </button>
        )}
        <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onStartRename)}>
          <Pencil className="icon-xs" aria-hidden />
          {t.rename.investigation}
        </button>
        {!archived && (
          <button
            type="button"
            role="menuitem"
            className="ws-inv-menu-item"
            aria-label={toggleLabel}
            onClick={runAndClose(() => onStatus(resolved ? 'active' : 'resolved'))}
          >
            {resolved ? <RotateCcw className="icon-xs" aria-hidden /> : <CircleCheck className="icon-xs" aria-hidden />}
            {toggleLabel}
          </button>
        )}
        {/* Nobody in charge: starting one is a step, not a detour through the picker. The server decides on open whether this page may. */}
        {linkableAgents && !archived && !investigation.assignee && (
          <button type="button" role="menuitem" className="ws-inv-menu-item" aria-haspopup="dialog" onClick={openPicker(true)}>
            <Plus className="icon-xs" aria-hidden />
            {`${t.herdr.launchAgent}…`}
          </button>
        )}
        {linkableAgents && !archived && (
          <button
            type="button"
            role="menuitem"
            className={`ws-inv-menu-item${assigneeName ? ' has-value' : ''}`}
            aria-haspopup="listbox"
            onClick={openPicker(false)}
          >
            <Bot className="icon-xs" aria-hidden />
            <span className="ws-inv-menu-text">
              {`${investigation.assignee ? t.herdr.switchAgent : t.herdr.linkAgent}…`}
              {assigneeName && <span className="ws-inv-menu-value is-prose">{t.herdr.currentAgent(assigneeName)}</span>}
            </span>
          </button>
        )}
        <hr className="ws-inv-menu-sep" />
        <CopyIdsMenuItems
          target={{ projectId: investigation.projectId, investigationId: investigation.id }}
          onDone={() => menuRef.current?.hidePopover()}
        />
        <hr className="ws-inv-menu-sep" />
        <button
          type="button"
          role="menuitem"
          className="ws-inv-menu-item"
          aria-label={archiveLabel}
          onClick={runAndClose(() => onStatus(archived ? 'active' : 'archived'))}
        >
          {archived ? <ArchiveRestore className="icon-xs" aria-hidden /> : <Archive className="icon-xs" aria-hidden />}
          {archiveLabel}
        </button>
      </div>
      {pickerAt && linkableAgents && (
        <AgentPicker
          at={pickerAt}
          agents={linkableAgents}
          assigned={investigation.assignee !== undefined}
          onAssign={onAssign}
          launchPath={archived ? undefined : workspacePaths.launchAgent(investigation.projectId, investigation.id)}
          onLaunched={(r) => showToast(t.herdr.launched(r.name, r.blocked))}
          startLaunching={pickerAt.launch}
          onClose={() => setPickerAt(null)}
        />
      )}
    </>
  );
}
