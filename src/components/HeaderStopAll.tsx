import { useCallback, useId, useRef, useState } from 'react';
import { OctagonX, TriangleAlert } from 'lucide-react';
import { isArchived, type PokeResult } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { postJson, requestJson } from '../sse/http.ts';
import { agentAuthRefusal } from '../sse/agentAuth.ts';
import { STOP_ALL_API_PATH, type StopAllCandidate, type StopAllPreview } from '../sse/protocol.ts';
import type { WorkspacesResult } from '../sse/useWorkspaces.ts';
import { AgentLoginForm } from './AgentLoginForm.tsx';
import { showToast } from './CopyIdsMenu.tsx';
import { IconButton } from './IconButton.tsx';
import { useDismiss } from './keys.ts';

const keyOf = (c: StopAllCandidate) => `${c.projectId}/${c.investigationId}`;

/**
 * Stops every running investigation at once, after the user checks the list. One whose agent runs outside a
 * worktree starts unchecked: that is usually the session delegating the work, which the user still needs.
 */
export function HeaderStopAll({ workspaces }: { workspaces: WorkspacesResult }) {
  const { t, content } = useI18n();
  const [open, setOpen] = useState(false);
  const [candidates, setCandidates] = useState<StopAllCandidate[] | 'login' | undefined>();
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const popoverId = useId();
  useDismiss(ref, close, { enabled: open });

  const projects = workspaces.snapshot?.projects ?? [];
  // The same test as a row's stop button, so the header shows it only while there is something to stop.
  const stoppable = projects.some((p) =>
    p.investigations.some((inv) => !isArchived(p, inv) && !inv.stopped && [...(inv.turnAgents ?? []), ...(inv.agents ?? [])].some((a) => a.send)),
  );
  if (!stoppable && !open) return null;

  const onError = (error: unknown) => {
    const refusal = agentAuthRefusal(error);
    if (refusal?.kind === 'password') return setCandidates('login');
    setOpen(false);
    if (refusal?.kind === 'locked') showToast(t.agentScreen.locked(refusal.retryAfterSec), 'error');
    else if (refusal?.kind === 'disabled') showToast(t.herdr.sendLocalOnly, 'error');
    else showToast(error instanceof Error ? error.message : String(error), 'error');
  };

  const load = () => {
    setCandidates(undefined);
    requestJson<StopAllPreview>(STOP_ALL_API_PATH).then(({ candidates }) => {
      setCandidates(candidates);
      setChecked(new Set(candidates.filter((c) => !c.outsideWorktree).map(keyOf)));
    }, onError);
  };

  const toggle = () => {
    if (!open) load();
    setOpen(!open);
  };

  const submit = async () => {
    if (!Array.isArray(candidates)) return;
    setBusy(true);
    try {
      const investigations = candidates.filter((c) => checked.has(keyOf(c))).map(({ projectId, investigationId }) => ({ projectId, investigationId }));
      const r = await postJson<PokeResult>(STOP_ALL_API_PATH, { investigations });
      showToast(t.herdr.stopped(r.sent.length, r.skipped.map((s) => s.reason)), 'sent');
      setOpen(false);
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  };

  const titleOf = (c: StopAllCandidate) => {
    const project = projects.find((p) => p.id === c.projectId);
    const investigation = project?.investigations.find((i) => i.id === c.investigationId);
    return { project: project?.name ?? c.projectId, title: investigation ? content(investigation.title) : c.investigationId };
  };

  return (
    <div ref={ref} className="header-inbox">
      <IconButton
        className="header-icon-btn is-danger"
        label={t.herdr.stopAll}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={toggle}
      >
        <OctagonX />
      </IconButton>
      {open && (
        <div id={popoverId} className="header-inbox-popover" role="dialog" aria-modal="false" aria-label={t.herdr.stopAll}>
          <div className="header-inbox-head">
            <span className="header-inbox-heading">
              <OctagonX className="icon-xs" aria-hidden />
              {t.herdr.stopAll}
            </span>
          </div>
          {candidates === 'login' ? (
            <AgentLoginForm onLoggedIn={load} onCancel={close} />
          ) : candidates === undefined ? (
            <p className="header-inbox-empty">{t.herdr.stopAllLoading}</p>
          ) : candidates.length === 0 ? (
            <p className="header-inbox-empty">{t.herdr.stopAllEmpty}</p>
          ) : (
            <>
              <p className="header-stop-all-hint">{t.herdr.stopAllHint}</p>
              <ul className="header-stop-all-list">
                {candidates.map((c) => {
                  const key = keyOf(c);
                  const { project, title } = titleOf(c);
                  return (
                    <li key={key}>
                      <label className="header-stop-all-item">
                        <input
                          type="checkbox"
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
                          <span className="header-stop-all-title">{title}</span>
                          <span className="header-stop-all-meta">
                            {project} · {c.agents.join(', ')}
                          </span>
                          {c.outsideWorktree && (
                            <span className={`header-stop-all-warn${checked.has(key) ? ' is-checked' : ''}`}>
                              <TriangleAlert className="icon-xs" aria-hidden />
                              {checked.has(key) ? t.herdr.stopAllOutsideChecked : t.herdr.stopAllOutside}
                            </span>
                          )}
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
                <button type="button" className="btn header-stop-all-submit" disabled={busy || checked.size === 0} aria-busy={busy} onClick={() => void submit()}>
                  <OctagonX className="icon-xs" aria-hidden />
                  {t.herdr.stopAllSubmit(checked.size)}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
