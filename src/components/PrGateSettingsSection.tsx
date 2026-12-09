import { useCallback, useEffect, useState } from 'react';
import { Plus, ShieldAlert } from 'lucide-react';
import { DEFAULT_PR_GATE, type PrGateCheck, type PrGateConfig } from '../domain/prGate.ts';
import type { ProjectMeta, ProjectSummary } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { requestJson, sendJson } from '../sse/http.ts';
import { HUMAN_CONFIRM_API_PATH, WORKSPACE_API_PATHS } from '../sse/protocol.ts';
import { showToast } from './CopyIdsMenu.tsx';
import { SettingSwitch } from './SettingSwitch.tsx';

interface ConfirmState {
  set: boolean;
  confirmed: boolean;
}

const CHECK_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * One project's PR gate: whether it is on, and its checks. Saving takes the user's confirmation
 * password, entered here a short while ago, because the gate decides when agents may skip asking.
 */
export function PrGateSettingsSection() {
  const { t } = useI18n();
  const s = t.settings.prGate;
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [projects, setProjects] = useState<readonly ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState('');
  const [saved, setSaved] = useState<{ gate: PrGateConfig; unconfirmed: boolean } | null>(null);
  const [draft, setDraft] = useState<PrGateConfig | null>(null);
  const [password, setPassword] = useState('');
  const [next, setNext] = useState('');
  // Typed twice: nobody can read the password back, so a typo would lock the user out.
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    requestJson<ConfirmState>(HUMAN_CONFIRM_API_PATH).then((res) => live && setConfirm(res), () => {});
    requestJson<{ projects: ProjectSummary[] }>(WORKSPACE_API_PATHS.projects).then(
      (res) => {
        if (!live) return;
        const open = res.projects.filter((p) => !p.archived);
        setProjects(open);
        setProjectId((current) => current || open[0]?.id || '');
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  const load = useCallback((id: string) => {
    if (!id) return;
    requestJson<{ project: ProjectMeta; prGateUnconfirmed?: true }>(`${WORKSPACE_API_PATHS.projects}/${encodeURIComponent(id)}`).then(
      (res) => {
        setSaved({ gate: res.project.prGate ?? DEFAULT_PR_GATE, unconfirmed: res.prGateUnconfirmed === true });
        setDraft(null);
      },
      () => {},
    );
  }, []);
  useEffect(() => load(projectId), [load, projectId]);

  // A server without the route, such as the scenario server in tests.
  if (!confirm) return null;

  const run = (work: Promise<unknown>, done: string) => {
    setBusy(true);
    work.then(() => showToast(done), (error: unknown) => showToast(message(error), 'error')).finally(() => setBusy(false));
  };
  const sendPassword = (method: 'PUT' | 'POST', body: Record<string, string>, done: string) =>
    run(
      sendJson<ConfirmState>(method, HUMAN_CONFIRM_API_PATH, body).then((res) => {
        setConfirm(res);
        setPassword('');
        setNext('');
        setRepeat('');
        // A new password makes every saved seal stale; show that at once.
        load(projectId);
      }),
      done,
    );

  const gate = draft ?? saved?.gate;
  const change = (index: number, patch: Partial<PrGateCheck>) =>
    gate && setDraft({ ...gate, checks: gate.checks.map((check, i) => (i === index ? ({ ...check, ...patch } as PrGateCheck) : check)) });
  const flag = (index: number, key: 'optional' | 'needsImage', on: boolean) => {
    if (!gate) return;
    const { [key]: _, ...rest } = gate.checks[index]!;
    setDraft({ ...gate, checks: gate.checks.map((check, i) => (i === index ? { ...rest, ...(on ? { [key]: true as const } : {}) } : check)) });
  };
  const isNew = (check: PrGateCheck) => !saved?.gate.checks.some((c) => c.id === check.id);
  // What the server would refuse, so Save stays off instead of answering with a schema error.
  const complete = !!gate && gate.checks.every((c, i) => CHECK_ID.test(c.id) && c.title.trim() && gate.checks.findIndex((o) => o.id === c.id) === i);
  const save = () => {
    if (!gate) return;
    const { seal: _, ...body } = gate;
    run(
      sendJson('PATCH', `${WORKSPACE_API_PATHS.projects}/${encodeURIComponent(projectId)}`, { prGate: body }).then(
        () => load(projectId),
        (error: unknown) => {
          // The confirmation ran out while the form was open.
          if ((error as { code?: string }).code === 'CONFIRMATION_REQUIRED') setConfirm({ set: true, confirmed: false });
          throw error;
        },
      ),
      s.saved,
    );
  };

  return (
    <section className="settings-section" aria-label={s.section}>
      <h3 className="settings-section-title is-cased">{s.section}</h3>
      <p className="settings-note">{s.description}</p>
      {!confirm.set ? (
        <form
          className="settings-pr-gate-form"
          onSubmit={(e) => {
            e.preventDefault();
            sendPassword('PUT', { password: next }, s.passwordSaved);
          }}
        >
          <p className="settings-note">{s.passwordUnset}</p>
          <label className="settings-row">
            <span className="settings-row-label">{s.newPassword}</span>
            <input className="settings-quick-input" type="password" autoComplete="new-password" minLength={8} value={next} onChange={(e) => setNext(e.target.value)} />
          </label>
          <label className="settings-row">
            <span className="settings-row-label">{s.repeatPassword}</span>
            <input className="settings-quick-input" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy || next.length < 8 || next !== repeat}>
            {s.setPassword}
          </button>
        </form>
      ) : !confirm.confirmed ? (
        <form
          className="settings-pr-gate-form"
          onSubmit={(e) => {
            e.preventDefault();
            sendPassword('POST', { password }, s.confirmed);
          }}
        >
          <label className="settings-row">
            <span className="settings-row-label">{s.password}</span>
            <input className="settings-quick-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy || !password}>
            {s.confirm}
          </button>
        </form>
      ) : (
        <p className="settings-note">{s.confirmed}</p>
      )}
      <label className="settings-row">
        <span className="settings-row-label">{s.project}</span>
        <select className="settings-quick-input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {saved?.unconfirmed && (
        <p className="settings-note is-warning" role="status">
          <ShieldAlert className="icon-xs" aria-hidden /> {s.unconfirmed}
        </p>
      )}
      {gate && (
        <fieldset className="settings-quick-task-fields" disabled={!confirm.confirmed || busy}>
          <SettingSwitch label={s.enabled} checked={gate.enabled} onChange={(enabled) => setDraft({ ...gate, enabled })} />
          {gate.checks.map((check, index) => (
            <details key={index} className="settings-quick-task" open={isNew(check)}>
              <summary>
                <span className="settings-quick-task-name">{check.title || check.id || s.add}</span>
                <span className="settings-note">{check.id}</span>
              </summary>
              <div className="settings-quick-task-fields">
                {isNew(check) && (
                  <label className="settings-row">
                    <span className="settings-row-label">{s.checkId}</span>
                    <input className="settings-quick-input" value={check.id} maxLength={40} spellCheck={false} placeholder="lint" onChange={(e) => change(index, { id: e.target.value.trim().toLowerCase() })} />
                  </label>
                )}
                <label className="settings-row">
                  <span className="settings-row-label">{s.checkTitle}</span>
                  <input className="settings-quick-input" value={check.title} maxLength={200} onChange={(e) => change(index, { title: e.target.value })} />
                </label>
                <label className="settings-row">
                  <span className="settings-row-label">{s.checkWhen}</span>
                  <input className="settings-quick-input" value={check.when ?? ''} maxLength={200} placeholder={s.checkWhenAlways} onChange={(e) => change(index, { when: e.target.value })} />
                </label>
                <SettingSwitch label={s.optional} checked={check.optional === true} onChange={(on) => flag(index, 'optional', on)} />
                <SettingSwitch label={s.needsImage} checked={check.needsImage === true} onChange={(on) => flag(index, 'needsImage', on)} />
              </div>
            </details>
          ))}
          <div className="settings-quick-actions">
            {/* ponytail: checks can be added and loosened but not removed here; add an archive switch when a list outgrows that. */}
            <button type="button" className="btn" onClick={() => setDraft({ ...gate, checks: [...gate.checks, { id: '', title: '' }] })}>
              <Plus className="icon-xs" aria-hidden />
              {s.add}
            </button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={!complete || (!draft && !saved?.unconfirmed)} aria-busy={busy}>
              {s.save}
            </button>
          </div>
        </fieldset>
      )}
      {confirm.set && (
        <details className="settings-quick-task">
          <summary>
            <span className="settings-quick-task-name">{s.changePassword}</span>
          </summary>
          <form
            className="settings-quick-task-fields"
            onSubmit={(e) => {
              e.preventDefault();
              sendPassword('PUT', { password: next, current: password }, s.passwordSaved);
            }}
          >
            <p className="settings-note">{s.changePasswordNote}</p>
            <label className="settings-row">
              <span className="settings-row-label">{s.currentPassword}</span>
              <input className="settings-quick-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <label className="settings-row">
              <span className="settings-row-label">{s.newPassword}</span>
              <input className="settings-quick-input" type="password" autoComplete="new-password" minLength={8} value={next} onChange={(e) => setNext(e.target.value)} />
            </label>
            <label className="settings-row">
              <span className="settings-row-label">{s.repeatPassword}</span>
              <input className="settings-quick-input" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
            </label>
            <button type="submit" className="btn" disabled={busy || !password || next.length < 8 || next !== repeat}>
              {s.changePassword}
            </button>
          </form>
        </details>
      )}
    </section>
  );
}
