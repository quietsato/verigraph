import { useId, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Archive, ArchiveRestore, BellRing, Bot, FileText, Hand, HandHelping, Hourglass, RefreshCw, CircleCheck, Ellipsis, FolderX, MessageCircleQuestion, OctagonX, Pencil, Pin, PinOff, Play, Plus, Power, RotateCcw, Tag } from 'lucide-react';
import { LABEL_MAX_LENGTH, LABELS_MAX, canSend, displayStatus, parseLabels, type AgentUsage, type HerdrAgentStatus, type InvestigationStatus, type CleanUpOutcome, type InvestigationSummary, type LinkableAgent, type PokeResult } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import type { Messages } from '../i18n/messages.ts';
import { postJson, recordUiUse, requestJson } from '../sse/http.ts';
import { workspacePaths } from '../sse/protocol.ts';
import { agentAuthRefusal } from '../sse/agentAuth.ts';
import { AgentLoginForm } from './AgentLoginForm.tsx';
import { AgentPicker, recordLaunch } from './AgentPicker.tsx';
import { CopyIdsMenuItems, openMenuAt, showToast } from './CopyIdsMenu.tsx';
import { copyInvestigationMarkdownFromServer } from './MarkdownExportControl.tsx';
import { HerdrAgentBadge, StopStateIcon, isStalled, primaryAgent } from './HerdrAgentBadge.tsx';
import { waitingOn } from '../domain/waiting.ts';
import { formatRelativeTime } from '../i18n/relativeTime.ts';
import { AwaitingCount, WaitPill, useMinuteClock } from './WaitPill.tsx';
import { selectionKey, useInvestigationSelection } from './InvestigationSelection.tsx';
import { InvestigationStatusIcon } from './InvestigationStatusIcon.tsx';
import { IconButton } from './IconButton.tsx';
import { InlineForm } from './InlineForm.tsx';
import { InlineRenameForm } from './InlineRenameForm.tsx';
import { isImeKey } from './keys.ts';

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
  onStatus: (status: InvestigationStatus) => Promise<void>;
  onRename: (title: string) => Promise<void>;
  /** herdr agents no investigation has; absent without herdr, which hides the link items. */
  linkableAgents: readonly LinkableAgent[] | undefined;
  onAssign: (conversationId: string | null) => Promise<void>;
  onStewardOptOut: (optOut: boolean) => Promise<void>;
  onLabels: (labels: string[]) => Promise<void>;
  /** Narrows the list to a label; absent where the row's list cannot narrow. */
  onPickLabel?: (label: string) => void;
}

/**
 * What the waiting lists and the tree rows share: the rename and question forms that take the row's place,
 * and the menu behind right-click and ⋯.
 */
export function useInvestigationRow(investigation: InvestigationSummary, title: string, handlers: InvestigationHandlers) {
  const { t } = useI18n();
  const [renaming, setRenaming] = useState(false);
  const [labeling, setLabeling] = useState(false);
  const agentSend = useAgentSend(investigation);
  // A menu change in flight, such as Resolve or Archive; the menu has closed, so the row's ⋯ spins for it.
  const [updating, setUpdating] = useState(false);
  const update =
    <A extends unknown[]>(run: (...args: A) => Promise<unknown>) =>
    (...args: A) => {
      if (updating) return;
      setUpdating(true);
      void run(...args).finally(() => setUpdating(false));
    };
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
  ) : labeling ? (
    <InlineRenameForm
      initialValue={(investigation.labels ?? []).join(', ')}
      label={t.workspace.labelsInput}
      placeholder={t.workspace.labelsPlaceholder}
      maxLength={LABELS_MAX * (LABEL_MAX_LENGTH + 2)}
      allowEmpty
      onCancel={() => setLabeling(false)}
      onSubmit={async (text) => {
        const labels = parseLabels(text);
        if (!labels) return false;
        await handlers.onLabels(labels);
        setLabeling(false);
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
    sending: agentSend.sending,
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      openMenu(e.clientX, e.clientY);
    },
    moreButton: (className: string) => (
      <IconButton
        className={className}
        label={t.workspace.moreActions(title)}
        aria-haspopup="menu"
        aria-controls={menuId}
        // The menu closes as its item runs, so the row's ⋯ spins in its place until the server answers; a poke spins the row's bell instead.
        aria-busy={updating || (agentSend.sending !== null && agentSend.sending !== 'poke')}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          openMenu(r.left, r.bottom + 2);
        }}
      >
        <Ellipsis className="icon-xs" />
      </IconButton>
    ),
    menu: (
      <InvestigationMenu
        menuRef={menuRef}
        menuId={menuId}
        investigation={investigation}
        pinned={handlers.pinned}
        onTogglePin={handlers.onTogglePin}
        onStartRename={() => setRenaming(true)}
        onStartLabels={() => setLabeling(true)}
        onStartAsk={agentSend.startAsk}
        onPoke={agentSend.poke}
        agentSend={agentSend}
        onStatus={update(handlers.onStatus)}
        linkableAgents={handlers.linkableAgents}
        onAssign={update(handlers.onAssign)}
        onStewardOptOut={update(handlers.onStewardOptOut)}
        onCleanUp={update(() => cleanUp(investigation, t))}
      />
    ),
  };
}

function showError(error: unknown) {
  showToast(error instanceof Error ? error.message : String(error), 'error');
}

type SendOutcome = 'sent' | 'password' | 'failed';

/** What the row sends: a question (null only opens its form), a plain poke, or an emergency stop or resume. */
type AgentRequest = { question: string | null | undefined } | { action: AgentAction };
type AgentAction = 'stop' | 'terminate' | 'resume';
type SentNow = 'ask' | 'poke' | 'stop' | 'resume';

/**
 * Tells the agents whose turn it is to read the graph, then toasts how many got it. A `question` is saved as
 * a memo first; null only checks that this page may send, which the question form does before it opens.
 * An `action` stops, ends or resumes the agents instead.
 * Another machine has to log in first; until it has, the outcome is 'password'. Sending is checked before
 * the memo, so a refused page saves none.
 */
export async function sendToAgents(investigation: InvestigationSummary, t: Messages, request: AgentRequest): Promise<SendOutcome> {
  try {
    if ('action' in request) {
      const r = await postJson<Partial<PokeResult> & { restarted?: boolean }>(
        workspacePaths.agentControl(investigation.projectId, investigation.id, request.action),
      );
      if (request.action === 'resume') showToast(t.herdr.resumed(r.restarted === true), 'sent');
      else showToast(t.herdr.stopped(r.sent?.length ?? 0, (r.skipped ?? []).map((s) => s.reason)), 'sent');
      return 'sent';
    }
    const { question } = request;
    const path = workspacePaths.poke(investigation.projectId, investigation.id);
    if (question !== undefined) await requestJson(path);
    if (question === null) return 'sent';
    if (question !== undefined) {
      await postJson(workspacePaths.graph(investigation.projectId, investigation.id, '/memos'), { text: t.herdr.askMemo(question) });
    }
    const r = await postJson<PokeResult>(path);
    const message = question !== undefined ? t.herdr.asked : t.herdr.poked;
    showToast(message(r.sent.length, r.skipped.map((s) => t.herdr.status[s.reason as HerdrAgentStatus] ?? s.reason)), r.sent.length > 0 ? 'sent' : 'unsent');
    return 'sent';
  } catch (error) {
    const refusal = agentAuthRefusal(error);
    switch (refusal?.kind) {
      case 'password':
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

/** The row's question form, its confirmation before ending an agent, or the login form when another machine has to log in first. */
function useAgentSend(investigation: InvestigationSummary) {
  const { t } = useI18n();
  // The question being written, null while the form is closed; kept when the login form cancels back to it.
  const [draft, setDraft] = useState<string | null>(null);
  const [confirmingTerminate, setConfirmingTerminate] = useState(false);
  // What waits for the login.
  const [awaitingPassword, setAwaitingPassword] = useState<{ request: AgentRequest } | null>(null);
  // Which of the poke, stop, resume or question check sent straight from a button or menu item waits on the server.
  const [sending, setSending] = useState<SentNow | null>(null);

  const send = async (request: AgentRequest): Promise<boolean> => {
    const outcome = await sendToAgents(investigation, t, request);
    if (outcome === 'password') {
      setDraft(null);
      setConfirmingTerminate(false);
      setAwaitingPassword({ request });
    } else if (outcome === 'sent') {
      setAwaitingPassword(null);
      setConfirmingTerminate(false);
      setDraft('question' in request && request.question === null ? '' : null);
    }
    return outcome === 'sent';
  };

  const form = awaitingPassword ? (
    <AgentLoginForm
      onCancel={() => {
        setAwaitingPassword(null);
        const { request } = awaitingPassword;
        if ('question' in request && typeof request.question === 'string') setDraft(request.question);
      }}
      onLoggedIn={() => void send(awaitingPassword.request)}
    />
  ) : confirmingTerminate ? (
    <ConfirmBar
      message={t.herdr.terminateConfirm}
      submitLabel={t.herdr.terminateSubmit}
      onCancel={() => setConfirmingTerminate(false)}
      onConfirm={() => send({ action: 'terminate' })}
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
      onSubmit={(question) => send({ question })}
    />
  ) : null;

  const sendNow = (kind: SentNow, request: AgentRequest) => () => {
    if (sending) return;
    setSending(kind);
    void send(request).finally(() => setSending(null));
  };

  return {
    form,
    sending,
    startAsk: sendNow('ask', { question: null }),
    poke: sendNow('poke', { question: undefined }),
    stop: sendNow('stop', { action: 'stop' }),
    startTerminate: () => sending === null && setConfirmingTerminate(true),
    resume: sendNow('resume', { action: 'resume' }),
  };
}

/** Asks before a step that cannot be undone from here; Escape cancels. */
function ConfirmBar({ message, submitLabel, onConfirm, onCancel }: { message: string; submitLabel: string; onConfirm: () => Promise<boolean>; onCancel: () => void }) {
  const { t } = useI18n();
  const [pending, setPending] = useState(false);
  return (
    <div
      className="ws-confirm"
      role="alertdialog"
      aria-label={message}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || isImeKey(e)) return;
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }}
    >
      <span className="ws-confirm-text">{message}</span>
      <span className="ws-confirm-actions">
        <button type="button" className="btn" autoFocus disabled={pending} onClick={onCancel}>
          {t.workspace.cancel}
        </button>
        <button
          type="button"
          className="btn btn-danger"
          disabled={pending}
          aria-busy={pending}
          onClick={() => {
            setPending(true);
            void onConfirm().finally(() => setPending(false));
          }}
        >
          {submitLabel}
        </button>
      </span>
    </div>
  );
}

/** An idle agent whose turn it is, or the assignee even with nothing new, on a herdr server the user lets Verigraph send to. */
export function isPokeable(investigation: InvestigationSummary): boolean {
  if (investigation.stopped) return false;
  return (investigation.turnAgents?.some(canSend) ?? false) || (investigation.agents?.some((agent) => agent.send) ?? false);
}

/** Some agent of the investigation runs on a herdr server the user lets Verigraph type into, so Esc reaches it. */
function canStop(investigation: InvestigationSummary): boolean {
  return (investigation.turnAgents?.some((agent) => agent.send) ?? false) || (investigation.agents?.some((agent) => agent.send) ?? false);
}

/** The menu's notify and stop items as buttons of their own, or resume while stopped, with a form in their place while one is needed. */
export function PokeButton({ investigation, className }: { investigation: InvestigationSummary; className: string }) {
  const { t } = useI18n();
  const agentSend = useAgentSend(investigation);
  if (agentSend.form) return agentSend.form;
  if (investigation.stopped) {
    // Where the stop button was, at its size; the line above the title says it is stopped.
    const label = `${t.herdr.stoppedTitle(investigation.stopped.terminated !== undefined)} ${t.herdr.resume}`;
    return (
      <IconButton className={className} label={label} disabled={agentSend.sending === 'resume'} aria-busy={agentSend.sending === 'resume'} onClick={agentSend.resume}>
        <Play className="icon-xs" aria-hidden />
      </IconButton>
    );
  }
  return (
    <>
      {isPokeable(investigation) && (
        <IconButton className={className} label={t.herdr.poke} disabled={agentSend.sending === 'poke'} aria-busy={agentSend.sending === 'poke'} onClick={agentSend.poke}>
          <BellRing className="icon-xs" aria-hidden />
        </IconButton>
      )}
      {canStop(investigation) && (
        <IconButton className={`${className} is-danger`} label={t.herdr.stop} disabled={agentSend.sending === 'stop'} aria-busy={agentSend.sending === 'stop'} onClick={agentSend.stop}>
          <OctagonX className="icon-xs" aria-hidden />
        </IconButton>
      )}
    </>
  );
}

/** Closes the herdr workspace of a resolved or archived investigation's assignee, then toasts what happened. */
async function cleanUp(investigation: InvestigationSummary, t: Messages) {
  try {
    const { outcome } = await postJson<{ outcome: CleanUpOutcome }>(
      workspacePaths.cleanUp(investigation.projectId, investigation.id),
    );
    showToast(t.herdr.cleanedUp[outcome], outcome === 'closed' ? 'closed' : outcome === 'refused' ? 'error' : 'info');
  } catch (error) {
    showError(error);
  }
}

/** Right-click and ⋯ menu of an investigation, shared by the tree rows and the waiting lists above them. */
function InvestigationMenu({
  menuRef,
  menuId,
  investigation,
  pinned,
  onTogglePin,
  onStartRename,
  onStartLabels,
  onStartAsk,
  onPoke,
  agentSend,
  onStatus,
  linkableAgents,
  onAssign,
  onStewardOptOut,
  onCleanUp,
}: {
  menuRef: RefObject<HTMLDivElement | null>;
  menuId: string;
  investigation: InvestigationSummary;
  pinned: boolean;
  onTogglePin: () => void;
  onStartRename: () => void;
  onStartLabels: () => void;
  onStartAsk: () => void;
  onPoke: () => void;
  agentSend: Pick<ReturnType<typeof useAgentSend>, 'stop' | 'startTerminate' | 'resume'>;
  onStatus: (status: InvestigationStatus) => void;
  linkableAgents: readonly LinkableAgent[] | undefined;
  onAssign: (conversationId: string | null) => void;
  onStewardOptOut: (optOut: boolean) => void;
  onCleanUp: () => void;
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
        {/* The row shows no mark, so the menu says it first: the way back, with what the stop holds back under it. */}
        {investigation.stopped && (
          <>
            <button type="button" role="menuitem" className="ws-inv-menu-item has-value" onClick={runAndClose(agentSend.resume)}>
              <Play className="icon-xs" aria-hidden />
              <span className="ws-inv-menu-text">
                {t.herdr.resume}
                <span className="ws-inv-menu-value is-prose">{t.herdr.stoppedTitle(investigation.stopped.terminated !== undefined)}</span>
              </span>
            </button>
            <hr className="ws-inv-menu-sep" />
          </>
        )}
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
        {!investigation.stopped && canStop(investigation) && (
          <button type="button" role="menuitem" className="ws-inv-menu-item is-danger" onClick={runAndClose(agentSend.stop)}>
            <OctagonX className="icon-xs" aria-hidden />
            {t.herdr.stop}
          </button>
        )}
        {/* Only the assignee's process is ended, so the item needs it on a server Verigraph types into. */}
        {!investigation.stopped?.terminated && investigation.assignee && investigation.agents?.some((agent) => agent.send) && (
          <button type="button" role="menuitem" className="ws-inv-menu-item is-danger" onClick={runAndClose(agentSend.startTerminate)}>
            <Power className="icon-xs" aria-hidden />
            {`${t.herdr.terminate}…`}
          </button>
        )}
        {!investigation.stopped && investigation.agents?.some((agent) => agent.send) && (
          <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onStartAsk)}>
            <MessageCircleQuestion className="icon-xs" aria-hidden />
            {t.herdr.ask}
          </button>
        )}
        <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onStartRename)}>
          <Pencil className="icon-xs" aria-hidden />
          {t.rename.investigation}
        </button>
        <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onStartLabels)}>
          <Tag className="icon-xs" aria-hidden />
          {t.workspace.editLabels}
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
        {investigation.stewardOptOut ? (
          <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(() => onStewardOptOut(false))}>
            <HandHelping className="icon-xs" aria-hidden />
            {t.herdr.stewardOptIn}
          </button>
        ) : (
          <button type="button" role="menuitem" className="ws-inv-menu-item has-value" onClick={runAndClose(() => onStewardOptOut(true))}>
            <Hand className="icon-xs" aria-hidden />
            <span className="ws-inv-menu-text">
              {t.herdr.stewardOptOut}
              <span className="ws-inv-menu-value is-prose">{t.herdr.stewardOptOutHint}</span>
            </span>
          </button>
        )}
        <hr className="ws-inv-menu-sep" />
        <button
          type="button"
          role="menuitem"
          className="ws-inv-menu-item"
          onClick={closeMenuThen(menuRef, () => void copyInvestigationMarkdownFromServer(investigation.projectId, investigation.id, t))}
        >
          <FileText className="icon-xs" aria-hidden />
          {t.workspace.copyAsMarkdown}
        </button>
        <CopyIdsMenuItems
          target={{ projectId: investigation.projectId, investigationId: investigation.id }}
          onDone={() => menuRef.current?.hidePopover()}
        />
        <hr className="ws-inv-menu-sep" />
        {/* Beside archiving, its other way to close the agent, and away from the everyday items. */}
        {(resolved || archived) && investigation.agents?.some((agent) => agent.send) && (
          <button type="button" role="menuitem" className="ws-inv-menu-item" onClick={runAndClose(onCleanUp)}>
            <FolderX className="icon-xs" aria-hidden />
            {t.herdr.cleanUp}
          </button>
        )}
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
          onLaunchOutcome={(outcome) => recordLaunch({ projectId: investigation.projectId, investigationId: investigation.id, via: 'menu', outcome })}
          startLaunching={pickerAt.launch}
          onClose={() => setPickerAt(null)}
        />
      )}
    </>
  );
}

/** One investigation in any sidebar list: the tree, the flat list and the waiting lists show the same row. */
export function InvestigationRow({
  investigation,
  title,
  projectName,
  current,
  extra,
  ...handlers
}: InvestigationHandlers & {
  investigation: InvestigationSummary;
  title: string;
  projectName?: string;
  current: boolean;
  /** What only one waiting list knows, such as its ask changes; shown before the row's own badges. */
  extra?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const row = useInvestigationRow(investigation, title, handlers);
  const selection = useInvestigationSelection();
  const key = selectionKey(investigation.projectId, investigation.id);
  const selected = selection?.keys.has(key) ?? false;
  const sessions = investigation.activeSessions.length;
  const awaiting = investigation.awaitingHumanCount ?? 0;
  const now = useMinuteClock();
  const waiting = waitingOn(investigation, now);
  const agent = primaryAgent(investigation.agents ?? []);
  const status = displayStatus(investigation);
  const statusLabel = t.workspace.status[status];
  const archived = investigation.status === 'archived';
  const updatedRelative = formatRelativeTime(investigation.updatedAt, locale);
  const updatedWhileArchived =
    archived && investigation.updatedWhileArchivedAt
      ? t.workspace.updatedWhileArchived(formatRelativeTime(investigation.updatedWhileArchivedAt, locale))
      : null;
  // Node count, update time and the rest live in the tooltip so each row stays one line; only the waiting badges stay visible.
  const tooltip = [
    `${projectName ? `${projectName} / ` : ''}${title}`,
    statusLabel,
    investigation.isDemo ? t.workspace.demo : null,
    t.workspace.nodeCount(investigation.nodeCount),
    t.workspace.lastDagUpdate(updatedRelative),
    updatedWhileArchived,
    sessions > 0 ? t.sessions.count(sessions) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  if (row.form) return <li className={`ws-tree-inv is-renaming ${current ? 'is-current' : ''}`}>{row.form}</li>;

  return (
    <li className={`ws-tree-inv ${current ? 'is-current' : ''}${selected ? ' is-selected' : ''}`} data-inv-key={selection ? key : undefined} onContextMenu={row.onContextMenu}>
      <button
        type="button"
        className="ws-tree-inv-btn"
        aria-current={current ? 'true' : undefined}
        aria-pressed={selection && selection.keys.size > 0 ? selected : undefined}
        title={tooltip}
        onKeyDown={(e) => selection?.handleKey(key, e)}
        onClick={(e) => {
          if (selection?.handleClick(key, e)) return;
          selection?.clear();
          handlers.onSelect();
        }}
        onDoubleClick={row.startRename}
      >
        <InvestigationStatusIcon status={status} />
        <span className="ws-tree-inv-body">
          {projectName && <span className="ws-inv-project">{projectName}</span>}
          <span className="ws-tree-inv-title">{title}</span>
          {investigation.labels && investigation.labels.length > 0 && (
            <span className="ws-inv-labels">
              {investigation.labels.map((label) => (
                // The row is a button, so a label cannot be one; the mouse narrows by it, the keyboard types it into the filter.
                <span
                  key={label}
                  className={`ws-inv-label${handlers.onPickLabel ? ' is-link' : ''}`}
                  style={{ '--label-hue': labelHue(label) } as CSSProperties}
                  title={handlers.onPickLabel ? t.workspace.filterByLabel(label) : undefined}
                  onClick={
                    handlers.onPickLabel
                      ? (e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          handlers.onPickLabel!(label);
                        }
                      : undefined
                  }
                  onDoubleClick={(e) => e.stopPropagation()}
                >
                  {label}
                </span>
              ))}
            </span>
          )}
          {(agent || investigation.stopped) && (
            // The badge moves here from the row's end, so the title gets the full width.
            // Stopped replaces the agent's own status, which no longer says whether anything will run.
            <span className="ws-inv-agent">
              {investigation.stopped ? (
                <>
                  <StopStateIcon terminated={investigation.stopped.terminated !== undefined} />
                  <span>{investigation.stopped.terminated ? t.herdr.terminatedPill : t.herdr.stoppedPill}</span>
                </>
              ) : (
                agent && (
                  <>
                    <HerdrAgentBadge investigation={investigation} />
                    <span aria-hidden>{t.herdr.status[agent.status]}</span>
                  </>
                )
              )}
              {agent?.name && <span className="ws-inv-agent-name">{agent.name}</span>}
              {/* The model stays whole; a long agent name gives way first. */}
              {agent?.usage?.model && (
                <span className="ws-inv-agent-model" title={agent.usage.model}>
                  · {modelLabel(agent.usage.model)}
                </span>
              )}
            </span>
          )}
          {agent?.usage && <AgentUsageText usage={agent.usage} />}
        </span>
        {updatedWhileArchived && (
          <span className="ws-archived-updated" aria-label={updatedWhileArchived}>
            <RefreshCw className="icon-xs" strokeWidth={2.5} aria-hidden />
          </span>
        )}
        {investigation.stewardOptOut && (
          <span className="ws-steward-optout" title={t.herdr.stewardOptedOut}>
            <Hand className="icon-xs" strokeWidth={2.5} aria-hidden />
            <span className="visually-hidden">{t.herdr.stewardOptedOutShort}</span>
          </span>
        )}
        {extra}
        <AwaitingCount count={awaiting} />
        {waiting && waiting.kind !== 'human' && (
          <WaitPill
            kind={waiting.kind}
            since={waiting.since}
            now={now}
            compact
            unread={waiting.kind === 'agent' && isStalled(investigation)}
          />
        )}
        {investigation.waitingOn && (
          // The row is a button, so the pill cannot be one; it takes the click with the mouse, and the
          // keyboard reaches the same target through the wait pill on the node.
          <span
            className="ws-agent-turn-pill is-waiting is-link"
            title={investigation.waitingOn.join('\n')}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handlers.onOpenWaitTarget(investigation.waitingOn![0]!);
            }}
          >
            <Hourglass className="icon-xs" strokeWidth={2.5} aria-hidden />
            {t.awaitingHuman.waitingOn(
              investigation.waitingOn.map((ref) => ref.slice(ref.indexOf('/') + 1)).join(', '),
            )}
          </span>
        )}
      </button>
      {/* Shown and hidden with the ⋯ beside it; a finger pins from the menu, which keeps the narrow row from crowding. */}
      <IconButton
        className="ws-icon-btn ws-tree-inv-more ws-tree-inv-pin"
        label={handlers.pinned ? t.workspace.unpinInvestigation : t.workspace.pinInvestigation}
        onClick={() => {
          if (!handlers.pinned) recordUiUse({ projectId: investigation.projectId, investigationId: investigation.id }, 'row-pin', 'use');
          handlers.onTogglePin();
        }}
      >
        {handlers.pinned ? <PinOff className="icon-xs" aria-hidden /> : <Pin className="icon-xs" aria-hidden />}
      </IconButton>
      {isPokeable(investigation) && (
        <IconButton className="ws-icon-btn ws-tree-inv-more" label={t.herdr.poke} disabled={row.sending === 'poke'} aria-busy={row.sending === 'poke'} onClick={row.poke}>
          <BellRing className="icon-xs" aria-hidden />
        </IconButton>
      )}
      {row.moreButton('ws-icon-btn ws-tree-inv-more')}
      {row.menu}
    </li>
  );
}

/** `claude-opus-5-5` as "Opus 5.5", the way Claude Code names it; an id of another shape as it is. */
export function modelLabel(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  const [, family, major, minor] = m ?? [];
  if (!family) return id;
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ''}`;
}

/** The agent's context and tokens, on a line under its status: "ctx 41% · 計 1.23M tok"; the tooltip spells out the context. */
function AgentUsageText({ usage }: { usage: AgentUsage }) {
  const { t, locale } = useI18n();
  const percent = usage.contextPercent !== undefined ? Math.round(usage.contextPercent) : undefined;
  // k and M in every locale: developers read token counts that way.
  const tokens = usage.tokens !== undefined ? t.herdr.tokens(new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 }).format(usage.tokens)) : undefined;
  const title = t.herdr.usageTitle(percent !== undefined ? `${percent}%` : '-', usage.tokens !== undefined ? new Intl.NumberFormat(locale).format(usage.tokens) : '-', usage.model ?? '-');
  return (
    <span className="ws-inv-agent-usage" title={title}>
      {/* Only the context turns amber: the total does not run out, and the row's other amber means a wait. */}
      {percent !== undefined && <span className={percent >= 80 ? 'is-warn' : undefined}>{t.herdr.context(percent)}</span>}
      {percent !== undefined && tokens && ' · '}
      {/* A narrow row moves the total to its own line rather than cutting it. */}
      {tokens && <span>{tokens}</span>}
    </span>
  );
}

/** A hue from the label's name, so the same label has the same color on every row without a setting. */
export function labelHue(label: string): number {
  let h = 0;
  for (const c of label) h = (h * 31 + c.codePointAt(0)!) % 360;
  return h;
}
