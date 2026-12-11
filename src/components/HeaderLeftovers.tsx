import { useCallback, useId, useRef, useState } from 'react';
import { Ghost } from 'lucide-react';
import type { LeftoverTree } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { postJson } from '../sse/http.ts';
import { LEFTOVERS_SEEN_API_PATH } from '../sse/protocol.ts';
import { IconButton } from './IconButton.tsx';
import { useDismiss } from './keys.ts';

/** Process trees whose parent exited, so the user notices them while many agents run. Shows only; stops nothing. */
export function HeaderLeftovers({ trees, defaultOpen = false }: { trees: readonly LeftoverTree[] | undefined; defaultOpen?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const popoverId = useId();
  useDismiss(ref, close, { enabled: open });

  if (!trees?.length) {
    // Closed once the list empties, so it does not open by itself when a tree shows up again.
    if (open) setOpen(false);
    return null;
  }
  const label = t.herdr.leftovers(trees.length);

  const toggle = () => {
    if (!open) postJson(LEFTOVERS_SEEN_API_PATH, {}).catch(() => {});
    setOpen(!open);
  };

  return (
    <div ref={ref} className="header-inbox">
      <IconButton
        className="header-icon-btn is-warning"
        label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={toggle}
      >
        <Ghost />
        <span className="header-inbox-badge is-muted" aria-hidden>
          {trees.length}
        </span>
      </IconButton>
      {open && (
        <div id={popoverId} className="header-inbox-popover" role="dialog" aria-modal="false" aria-label={label}>
          <div className="header-inbox-head">
            <span className="header-inbox-heading">
              <Ghost className="icon-xs" aria-hidden />
              {label}
            </span>
          </div>
          <p className="header-stop-all-hint">{t.herdr.leftoversHint}</p>
          <ul className="header-stop-all-list">
            {trees.map((tree) => (
              <li key={`${tree.pid} ${tree.args}`} className="header-stop-all-item">
                <span className="header-stop-all-text">
                  <code className="header-stop-all-title header-leftover-args" title={tree.args}>
                    {/* Breaks at a slash rather than inside a name. */}
                    {tree.args.split('/').flatMap((part, i) => (i === 0 ? [part] : [<wbr key={i} />, `/${part}`]))}
                  </code>
                  <span className="header-stop-all-meta">{t.herdr.leftoversMeta(Math.round(tree.rssKb / 1024), tree.count, tree.pid)}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
