import { useCallback, useId, useRef, useState } from 'react';
import { Inbox as InboxIcon } from 'lucide-react';
import { listWaiting } from '../domain/waiting.ts';
import { isArchived } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import type { WorkspacesResult } from '../sse/useWorkspaces.ts';
import { IconButton } from './IconButton.tsx';
import { Inbox, useInvestigationHandlers } from './WorkspaceSidebar.tsx';
import { useDismiss } from './keys.ts';

/**
 * The sidebar's inbox behind one header button, so what waits across every
 * project stays in reach while the sidebar is closed. The badge counts
 * investigations, like the inbox section headings, not questions.
 */
export function HeaderInbox({ workspaces, defaultOpen = false }: { workspaces: WorkspacesResult; defaultOpen?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const { handlersFor } = useInvestigationHandlers(workspaces, () => setOpen(false));
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const popoverId = useId();
  const projects = workspaces.snapshot?.projects ?? [];
  let waiting = 0;
  for (const p of projects) {
    for (const inv of p.investigations) if (!isArchived(p, inv) && (inv.awaitingHumanCount ?? 0) > 0) waiting++;
  }

  useDismiss(ref, close, { enabled: open });

  const label = waiting > 0 ? t.header.inboxWithCount(waiting) : t.header.inbox;
  return (
    <div ref={ref} className="header-inbox">
      <IconButton
        className="header-icon-btn"
        label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <InboxIcon />
        {waiting > 0 && (
          <span className="header-inbox-badge" aria-hidden>
            {waiting}
          </span>
        )}
      </IconButton>
      {open && (
        <div id={popoverId} className="header-inbox-popover" role="dialog" aria-modal="false" aria-label={t.header.inbox}>
          <div className="header-inbox-head">
            <span className="header-inbox-heading">{t.header.inbox}</span>
            <span className="header-inbox-scope">{t.header.inboxScope}</span>
          </div>
          <Inbox
            projects={projects}
            pinnedKeys={[]}
            currentProjectId={workspaces.project?.id ?? null}
            currentInvestigationId={workspaces.investigation?.id ?? null}
            handlersFor={handlersFor}
          />
          {listWaiting(projects, Date.now()).length === 0 && (
            <p className="header-inbox-empty">{t.header.inboxEmpty}</p>
          )}
        </div>
      )}
    </div>
  );
}
