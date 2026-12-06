import { BellOff, BellRing, CircleAlert, Copy, FolderX, Info } from 'lucide-react';
import { useEffect, useState } from 'react';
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

interface ToastDetail {
  message: string;
  kind: ToastKind;
}

export function showToast(message: string, kind: ToastKind = 'copy') {
  window.dispatchEvent(new CustomEvent<ToastDetail>(TOAST_EVENT, { detail: { message, kind } }));
}

/**
 * Mount once. Both live regions stay in the DOM so screen readers announce each message:
 * an error goes to the alert one, which interrupts, and stays longer to be read.
 */
export function ToastHost() {
  const [toast, setToast] = useState<(ToastDetail & { key: number }) | null>(null);

  useEffect(() => {
    const onToast = (e: Event) => setToast({ ...(e as CustomEvent<ToastDetail>).detail, key: Date.now() });
    window.addEventListener(TOAST_EVENT, onToast);
    return () => window.removeEventListener(TOAST_EVENT, onToast);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.kind === 'error' ? 6000 : 2000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const Icon = toast ? TOAST_ICONS[toast.kind] : null;
  const isError = toast?.kind === 'error';
  const content = toast && Icon && (
    <div key={toast.key} className={isError ? 'toast is-error' : 'toast'}>
      <Icon className="icon-xs" aria-hidden />
      {toast.message}
    </div>
  );
  return (
    <>
      <div className="toast-region" role="status" aria-live="polite">
        {!isError && content}
      </div>
      <div className="toast-region" role="alert">
        {isError && content}
      </div>
    </>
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
