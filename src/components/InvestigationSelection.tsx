import { createContext, useCallback, useContext, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Archive, CircleCheck, RotateCcw, X } from 'lucide-react';
import type { InvestigationStatus } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import type { WorkspacesResult } from '../sse/useWorkspaces.ts';
import { IconButton } from './IconButton.tsx';

/** Key of a row in the selection: ids cannot contain `/`, so it is unambiguous. */
export const selectionKey = (projectId: string, investigationId: string) => `${projectId}/${investigationId}`;

/** The keys between `from` and `to` in `order`, both ends included, whichever comes first. Just `to` when `from` is not listed. */
export function keysBetween(order: readonly string[], from: string | null, to: string): string[] {
  const a = from === null ? -1 : order.indexOf(from);
  const b = order.indexOf(to);
  if (a < 0 || b < 0) return [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

interface Selection {
  keys: ReadonlySet<string>;
  /** Takes a row's click when it holds Shift or Cmd/Ctrl; false leaves a plain click to the row. */
  handleClick: (key: string, e: MouseEvent) => boolean;
  /** Shift+↑/↓ extends the selection to the neighbouring row and moves focus there; Escape clears it. */
  handleKey: (key: string, e: KeyboardEvent) => void;
  clear: () => void;
}

const SelectionContext = createContext<Selection | null>(null);

/** Null outside the provider, so rows elsewhere (the inbox) just open their investigation. */
export const useInvestigationSelection = () => useContext(SelectionContext);

/**
 * Shift+click selects the rows from the last clicked one to this one, in the order they show;
 * Cmd/Ctrl+click adds or removes one row. `treeRef` holds the rows, each marked with `data-inv-key`.
 */
export function InvestigationSelectionProvider({ treeRef, children }: { treeRef: RefObject<HTMLElement | null>; children: ReactNode }) {
  const [keys, setKeys] = useState<ReadonlySet<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const clear = useCallback(() => {
    anchor.current = null;
    setKeys((prev) => (prev.size === 0 ? prev : new Set()));
  }, []);
  // Rows in a closed archive are in the DOM but not on screen; ranges must not take them.
  const visibleRows = useCallback(
    () => [...(treeRef.current?.querySelectorAll<HTMLElement>('[data-inv-key]') ?? [])].filter((el) => el.checkVisibility()),
    [treeRef],
  );
  const handleKey = useCallback(
    (key: string, e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // The sidebar overlay closes on Escape unless it was taken; a selection takes it first.
        if (keys.size > 0) e.preventDefault();
        clear();
        return;
      }
      if (!e.shiftKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      const rows = visibleRows();
      const next = rows[rows.findIndex((el) => el.dataset.invKey === key) + (e.key === 'ArrowDown' ? 1 : -1)];
      if (!next) return;
      e.preventDefault();
      anchor.current ??= key;
      const range = keysBetween(rows.map((el) => el.dataset.invKey!), anchor.current, next.dataset.invKey!);
      // ponytail: only adds, so shrinking the range with the opposite arrow needs Cmd/Ctrl+click; add if asked
      setKeys((prev) => new Set([...prev, ...range]));
      next.querySelector<HTMLElement>('.ws-tree-inv-btn')?.focus();
    },
    [clear, keys, visibleRows],
  );
  const handleClick = useCallback(
    (key: string, e: MouseEvent) => {
      if (e.shiftKey) {
        const order = visibleRows().map((el) => el.dataset.invKey!);
        const range = keysBetween([...new Set(order)], anchor.current, key);
        setKeys((prev) => new Set([...prev, ...range]));
      } else if (e.metaKey || e.ctrlKey) {
        setKeys((prev) => {
          const next = new Set(prev);
          if (!next.delete(key)) next.add(key);
          return next;
        });
        anchor.current = key;
      } else {
        return false;
      }
      anchor.current ??= key;
      return true;
    },
    [visibleRows],
  );
  const value = useMemo(() => ({ keys, handleClick, handleKey, clear }), [keys, handleClick, handleKey, clear]);
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

/** Keeps rows inside from taking part in the selection: the inbox lists the same investigations a second time. */
export function WithoutInvestigationSelection({ children }: { children: ReactNode }) {
  return <SelectionContext.Provider value={null}>{children}</SelectionContext.Provider>;
}

/** Sets the status of every selected investigation at once. */
export function SelectionBar({ actions }: { actions: WorkspacesResult['actions'] }) {
  const { t } = useI18n();
  const selection = useInvestigationSelection();
  // The status being applied: its button spins, and the others and × do nothing until it settles.
  const [applying, setApplying] = useState<InvestigationStatus | null>(null);
  if (!selection || selection.keys.size === 0) return null;
  const apply = async (status: InvestigationStatus) => {
    if (applying) return;
    setApplying(status);
    // A failure shows in the sidebar's error banner, like the menu's one-row change.
    await Promise.all(
      [...selection.keys].map((key) => {
        const [projectId, investigationId] = key.split('/') as [string, string];
        return actions.updateInvestigation(projectId, investigationId, { status });
      }),
    );
    setApplying(null);
    selection.clear();
  };
  return (
    <div className="ws-selection-bar" role="toolbar" aria-label={t.workspace.bulkActions}>
      <div className="ws-selection-head">
        <IconButton className="ws-icon-btn" label={t.workspace.bulkClear} onClick={() => applying === null && selection.clear()}>
          <X className="icon-xs" />
        </IconButton>
        <span className="ws-selection-count">{t.workspace.selectedCount(selection.keys.size)}</span>
      </div>
      <div className="ws-selection-actions">
        <button type="button" className="ws-selection-action" aria-label={t.workspace.bulkResolve} aria-busy={applying === 'resolved'} onClick={() => void apply('resolved')}>
          <CircleCheck className="icon-xs" aria-hidden />
          {t.workspace.bulkResolveShort}
        </button>
        <button type="button" className="ws-selection-action" aria-label={t.workspace.bulkReopen} aria-busy={applying === 'active'} onClick={() => void apply('active')}>
          <RotateCcw className="icon-xs" aria-hidden />
          {t.workspace.bulkReopenShort}
        </button>
        <button type="button" className="ws-selection-action" aria-busy={applying === 'archived'} onClick={() => void apply('archived')}>
          <Archive className="icon-xs" aria-hidden />
          {t.workspace.archive}
        </button>
      </div>
    </div>
  );
}
