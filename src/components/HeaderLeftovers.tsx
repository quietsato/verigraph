import { useCallback, useId, useRef, useState } from 'react';
import { FolderX, Ghost, OctagonX } from 'lucide-react';
import type { LeftoverTree } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { postJson } from '../sse/http.ts';
import { LEFTOVERS_SEEN_API_PATH, LEFTOVERS_STOP_API_PATH } from '../sse/protocol.ts';
import { showToast } from './CopyIdsMenu.tsx';
import { IconButton } from './IconButton.tsx';
import { useDismiss } from './keys.ts';

const keyOf = (tree: LeftoverTree) => `${tree.pid} ${tree.startedAt}`;
const inDeleted = (trees: readonly LeftoverTree[] | undefined) => new Set(trees?.filter((tree) => tree.deleted && tree.startedAt).map(keyOf));

/**
 * Process trees whose parent exited, so the user notices them while many agents run. The header counts the trees in
 * deleted worktrees, which nobody needs any more; the list stops the ones the user leaves checked.
 */
export function HeaderLeftovers({ trees, defaultOpen = false, now = Date.now() }: { trees: readonly LeftoverTree[] | undefined; defaultOpen?: boolean; now?: number }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => inDeleted(trees));
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const popoverId = useId();
  useDismiss(ref, close, { enabled: open });

  if (!trees?.length) {
    // Closed once the list empties, so it does not open by itself when a tree shows up again.
    if (open) setOpen(false);
    return null;
  }
  const deleted = trees.filter((tree) => tree.deleted).length;
  const label = deleted ? t.herdr.leftoversDeleted(deleted) : t.herdr.leftovers(trees.length);
  const selected = trees.filter((tree) => tree.startedAt && checked.has(keyOf(tree)));

  const toggle = () => {
    if (!open) {
      postJson(LEFTOVERS_SEEN_API_PATH, {}).catch(() => {});
      setChecked(inDeleted(trees));
    }
    setOpen(!open);
  };

  const submit = async () => {
    setBusy(true);
    try {
      const r = await postJson<{ stopped: number }>(LEFTOVERS_STOP_API_PATH, { trees: selected.map(({ pid, startedAt }) => ({ pid, startedAt })) });
      showToast(t.herdr.leftoversStopped(r.stopped), 'sent');
      setOpen(false);
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={ref} className="header-inbox">
      <IconButton
        className={`header-icon-btn${deleted ? ' is-warning' : ''}`}
        label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={toggle}
      >
        <Ghost />
        {deleted > 0 && (
          <span className="header-inbox-badge is-muted" aria-hidden>
            {deleted}
          </span>
        )}
      </IconButton>
      {open && (
        <div id={popoverId} className="header-inbox-popover" role="dialog" aria-modal="false" aria-label={label}>
          <div className="header-inbox-head">
            <span className="header-inbox-heading">
              <Ghost className="icon-xs" aria-hidden />
              {t.herdr.leftovers(trees.length)}
            </span>
          </div>
          <p className="header-stop-all-hint">{t.herdr.leftoversHint}</p>
          <ul className="header-stop-all-list">
            {trees.map((tree) => {
              const key = keyOf(tree);
              const meta = [tree.dir, tree.startedAt && t.herdr.leftoversAge(now - tree.startedAt), t.herdr.leftoversMeta(Math.round(tree.rssKb / 1024), tree.count, tree.pid)];
              return (
                <li key={`${tree.pid} ${tree.args}`}>
                  <label className="header-stop-all-item">
                    <input
                      type="checkbox"
                      // Without its start time the tree cannot be told apart from a later process given the same PID.
                      disabled={!tree.startedAt}
                      checked={checked.has(key)}
                      onChange={(e) =>
                        setChecked((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(key);
                          else next.delete(key);
                          return next;
                        })
                      }
                    />
                    <span className="header-stop-all-text">
                      <code className="header-stop-all-title header-leftover-args" title={tree.args}>
                        {/* Breaks at a slash rather than inside a name. */}
                        {tree.args.split('/').flatMap((part, i) => (i === 0 ? [part] : [<wbr key={i} />, `/${part}`]))}
                      </code>
                      <span className="header-stop-all-meta">
                        {tree.deleted && (
                          <span className="header-leftover-deleted" title={t.herdr.leftoversDeletedMark} role="img" aria-label={t.herdr.leftoversDeletedMark}>
                            <FolderX className="icon-xs" aria-hidden />
                          </span>
                        )}
                        {meta.filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="header-stop-all-actions">
            <button type="button" className="btn" onClick={close}>
              {t.herdr.stopAllCancel}
            </button>
            <button type="button" className="btn btn-danger" disabled={busy || selected.length === 0} aria-busy={busy} onClick={() => void submit()}>
              <OctagonX className="icon-xs" aria-hidden />
              {t.herdr.leftoversStop(selected.length)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
