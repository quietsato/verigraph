import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { DEFAULT_PR_GATE, type PrGateCheck, type PrGateConfig } from '../domain/prGate.ts';
import type { ProjectMeta, ProjectSummary } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { requestJson, sendJson } from '../sse/http.ts';
import { WORKSPACE_API_PATHS } from '../sse/protocol.ts';
import { showToast } from './CopyIdsMenu.tsx';
import { SettingSwitch } from './SettingSwitch.tsx';

const CHECK_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** One project's PR gate: the switch saves at once, edits to the checks wait for Save. */
export function PrGateSettingsSection() {
  const { t } = useI18n();
  const s = t.settings.prGate;
  const [projects, setProjects] = useState<readonly ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState('');
  const [saved, setSaved] = useState<PrGateConfig | null>(null);
  const [diffOn, setDiffOn] = useState(false);
  const [canEdit, setCanEdit] = useState(true);
  const [draft, setDraft] = useState<PrGateConfig | null>(null);
  const [busy, setBusy] = useState(false);
  // The project on screen, so a late answer for another project is dropped instead of saved over this one.
  const shown = useRef('');

  useEffect(() => {
    let live = true;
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
    if (shown.current !== id) {
      shown.current = id;
      setSaved(null);
      setDraft(null);
    }
    if (!id) return;
    requestJson<{ project: ProjectMeta; canEdit: boolean }>(`${WORKSPACE_API_PATHS.projects}/${encodeURIComponent(id)}`).then(
      (res) => {
        if (shown.current !== id) return;
        setSaved(res.project.prGate ?? DEFAULT_PR_GATE);
        setDiffOn(res.project.structureDiff === true);
        setCanEdit(res.canEdit);
        setDraft(null);
      },
      () => {},
    );
  }, []);
  useEffect(() => load(projectId), [load, projectId]);

  const run = (work: Promise<unknown>, done: string) => {
    setBusy(true);
    work.then(() => showToast(done), (error: unknown) => showToast(message(error), 'error')).finally(() => setBusy(false));
  };
  const patch = (prGate: PrGateConfig) => sendJson('PATCH', `${WORKSPACE_API_PATHS.projects}/${encodeURIComponent(projectId)}`, { prGate });

  const gate = draft ?? saved;
  const change = (index: number, patch: Partial<PrGateCheck>) =>
    gate && setDraft({ ...gate, checks: gate.checks.map((check, i) => (i === index ? ({ ...check, ...patch } as PrGateCheck) : check)) });
  const flag = (index: number, key: 'optional' | 'needsImage', on: boolean) => {
    if (!gate) return;
    const { [key]: _, ...rest } = gate.checks[index]!;
    setDraft({ ...gate, checks: gate.checks.map((check, i) => (i === index ? { ...rest, ...(on ? { [key]: true as const } : {}) } : check)) });
  };
  const isNew = (check: PrGateCheck) => !saved?.checks.some((c) => c.id === check.id);
  // What the server would refuse, so Save stays off instead of answering with a schema error.
  const complete = !!gate && gate.checks.every((c, i) => CHECK_ID.test(c.id) && c.title.trim() && gate.checks.findIndex((o) => o.id === c.id) === i);
  const save = () => gate && run(patch(gate).then(() => load(projectId)), s.saved);
  // The switch saves at once with the saved checks, leaving unsaved edits to the checks in the form.
  const toggle = (enabled: boolean) =>
    saved &&
    run(
      patch({ ...saved, enabled }).then(() => {
        if (shown.current !== projectId) return;
        setSaved({ ...saved, enabled });
        setDraft((d) => d && { ...d, enabled });
      }),
      enabled ? s.turnedOn : s.turnedOff,
    );

  const toggleDiff = (on: boolean) =>
    run(
      sendJson('PATCH', `${WORKSPACE_API_PATHS.projects}/${encodeURIComponent(projectId)}`, { structureDiff: on }).then(() => {
        if (shown.current === projectId) setDiffOn(on);
      }),
      on ? s.structureDiffOn : s.structureDiffOff,
    );

  if (projects.length === 0) return null;
  return (
    <section className="settings-section" aria-label={s.section}>
      <h3 className="settings-section-title is-cased">{s.section}</h3>
      <p className="settings-note">{s.description}</p>
      <label className="settings-row">
        <span className="settings-row-label">{s.project}</span>
        <select className="settings-quick-input" value={projectId} disabled={busy} onChange={(e) => setProjectId(e.target.value)}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {gate && (
        <fieldset className="settings-quick-task-fields settings-pr-gate" disabled={busy || !canEdit}>
          <SettingSwitch label={s.enabled} checked={saved?.enabled === true} onChange={toggle} />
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
            <button type="button" className="btn btn-primary" onClick={save} disabled={!complete || !draft} aria-busy={busy}>
              {s.save}
            </button>
          </div>
        </fieldset>
      )}
      {saved && (
        <fieldset className="settings-quick-task-fields" disabled={busy || !canEdit}>
          <SettingSwitch label={s.structureDiff} checked={diffOn} onChange={toggleDiff} />
          <p className="settings-note">{s.structureDiffNote}</p>
        </fieldset>
      )}
      {!canEdit && <p className="settings-note">{s.readOnly}</p>}
    </section>
  );
}
