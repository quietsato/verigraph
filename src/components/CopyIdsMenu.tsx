import { BellOff, BellRing, CircleAlert, Copy, FolderX, Info } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { useI18n } from '../i18n/I18nContext.tsx';

export interface IdTarget {
  projectId: string;
  investigationId: string;
  nodeId?: string;
}

/** The form users paste into chat to point an agent at an investigation or a node. */
export function idsForChat({ projectId, investigationId, nodeId }: IdTarget): string {
  const ids = `projectId: ${projectId}, investigationId: ${investigationId}`;
  return nodeId ? `${ids}, nodeId: ${nodeId}` : ids;
}

/** Shows a popover menu at (x, y), kept inside the viewport once its size is known. */
export function openMenuAt(menu: HTMLElement, x: number, y: number) {
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  menu.showPopover();
  const rect = menu.getBoundingClientRect();
  // Measure the viewport of the window the menu is in, which may be the panel's own window.
  const { innerWidth, innerHeight } = menu.ownerDocument.defaultView ?? window;
  if (rect.right > innerWidth - 8) menu.style.left = `${Math.max(8, innerWidth - rect.width - 8)}px`;
  if (rect.bottom > innerHeight - 8) menu.style.top = `${Math.max(8, y - rect.height)}px`;
}

const TOAST_EVENT = 'verigraph:toast';

/** What the toast reports; it picks the icon, and an error also gets the rose background. */
export type ToastKind = 'copy' | 'sent' | 'unsent' | 'closed' | 'info' | 'error';

const TOAST_ICONS = { copy: Copy, sent: BellRing, unsent: BellOff, closed: FolderX, info: Info, error: CircleAlert } as const;

/** A button on the toast, e.g. undo; the toast closes once it is pressed. */
export interface ToastAction {
  label: string;
  run: () => void;
}

interface ToastDetail {
  message: string;
  kind: ToastKind;
  action?: ToastAction | undefined;
}

export type Toast = ToastDetail & { key: number };

export function showToast(message: string, kind: ToastKind = 'copy', action?: ToastAction) {
  window.dispatchEvent(new CustomEvent<ToastDetail>(TOAST_EVENT, { detail: { message, kind, action } }));
}

/** Toasts with a button stay longer, so there is time to reach it. */
function toastDuration(toast: Toast): number {
  if (toast.action) return 8000;
  return toast.kind === 'error' ? 6000 : 2000;
}

/** At most this many toasts with a button stay stacked; the oldest goes first. */
const MAX_ACTION_TOASTS = 3;

/**
 * The toasts shown once `toast` arrives: it replaces the toasts without a button,
 * and joins the ones with a button, so an earlier undo stays reachable.
 */
export function nextToasts(shown: Toast[], toast: Toast): Toast[] {
  const kept = shown.filter((t) => t.action);
  return [...(toast.action ? kept.slice(-(MAX_ACTION_TOASTS - 1)) : kept), toast];
}

let toastKey = 0;

const CLEAR_EVENT = 'verigraph:toast-clear';

/** Closes the toasts with a button, e.g. once their undo no longer fits what is shown. */
export function clearActionToasts() {
  window.dispatchEvent(new Event(CLEAR_EVENT));
}

function ToastItem({ toast, paused, onDone }: { toast: Toast; paused: boolean; onDone: (key: number) => void }) {
  // A pause keeps the time left, so moving over the toasts does not restart it.
  const left = useRef(toastDuration(toast));
  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const timer = window.setTimeout(() => onDone(toast.key), left.current);
    return () => {
      window.clearTimeout(timer);
      left.current -= Date.now() - started;
    };
  }, [toast, paused, onDone]);
  const messageId = useId();
  const Icon = TOAST_ICONS[toast.kind];
  const classes = ['toast', toast.kind === 'error' && 'is-error', toast.action && 'has-action'].filter(Boolean).join(' ');
  return (
    <div className={classes} data-toast-key={toast.key}>
      <Icon className="icon-xs" aria-hidden />
      <span id={messageId}>{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          className="toast-action"
          aria-describedby={messageId}
          onClick={() => {
            toast.action!.run();
            onDone(toast.key);
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>
  );
}

/**
 * Mount once. Both live regions stay in the DOM so screen readers announce each message:
 * an error goes to the alert one, which interrupts, and stays longer to be read.
 * Toasts with a button do not close while the pointer or the focus is on them, and Escape closes the focused one.
 */
export function ToastHost() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const stack = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onToast = (e: Event) => {
      const toast = { ...(e as CustomEvent<ToastDetail>).detail, key: ++toastKey };
      setToasts((shown) => nextToasts(shown, toast));
    };
    const onClear = () => setToasts((shown) => shown.filter((t) => !t.action));
    window.addEventListener(TOAST_EVENT, onToast);
    window.addEventListener(CLEAR_EVENT, onClear);
    return () => {
      window.removeEventListener(TOAST_EVENT, onToast);
      window.removeEventListener(CLEAR_EVENT, onClear);
    };
  }, []);

  const done = useCallback((key: number) => setToasts((shown) => shown.filter((t) => t.key !== key)), []);
  // A toast that closes under the pointer or with the focus fires no leave or blur, so check again.
  useEffect(() => {
    const el = stack.current;
    if (!el?.contains(el.ownerDocument.activeElement)) setFocused(false);
    if (!el?.matches(':hover')) setHovered(false);
  }, [toasts]);

  const paused = hovered || focused;
  const region = (errors: boolean) =>
    toasts.filter((t) => (t.kind === 'error') === errors).map((t) => <ToastItem key={t.key} toast={t} paused={paused} onDone={done} />);
  const hold = {
    onMouseEnter: () => setHovered(true),
    onMouseLeave: () => setHovered(false),
    onFocus: () => setFocused(true),
    onBlur: (e: FocusEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const key = (e.target as HTMLElement).closest<HTMLElement>('[data-toast-key]')?.dataset.toastKey;
      if (key) done(Number(key));
    },
  };
  // Each toast is announced once as it arrives, not the whole stack again on every change.
  return (
    <div className="toast-stack" ref={stack} {...hold}>
      <div className="toast-region" role="status" aria-live="polite" aria-atomic="false" aria-relevant="additions">
        {region(false)}
      </div>
      <div className="toast-region" role="alert" aria-atomic="false" aria-relevant="additions">
        {region(true)}
      </div>
    </div>
  );
}

/**
 * Copy items for a right-click menu: all the ids first, then the clicked
 * item's own id, then its parent's. Each shows the exact text it copies.
 */
export function CopyIdsMenuItems({ target, onDone }: { target: IdTarget; onDone: () => void }) {
  const { t } = useI18n();
  const { projectId, investigationId, nodeId } = target;
  const items = [
    { label: t.workspace.copyAllIds, value: idsForChat(target), copied: t.workspace.copiedAllIds },
    nodeId
      ? { label: t.workspace.copyNodeId, value: nodeId, copied: t.workspace.copiedNodeId(nodeId) }
      : [
          { label: t.workspace.copyInvestigationId, value: investigationId, copied: t.workspace.copiedInvestigationId(investigationId) },
          { label: t.workspace.copyProjectId, value: projectId, copied: t.workspace.copiedProjectId(projectId) },
        ],
  ].flat();

  const copy = async (value: string, copied: string) => {
    onDone();
    try {
      await navigator.clipboard.writeText(value);
      showToast(copied);
    } catch {
      // Clipboard can be unavailable (insecure context); fail quietly.
    }
  };

  return items.map(({ label, value, copied }) => (
    <button
      key={label}
      type="button"
      role="menuitem"
      className="ws-inv-menu-item has-value"
      onClick={() => void copy(value, copied)}
    >
      <Copy className="icon-xs" aria-hidden />
      <span className="ws-inv-menu-text">
        {label}
        <span className="ws-inv-menu-value">{value}</span>
      </span>
    </button>
  ));
}
