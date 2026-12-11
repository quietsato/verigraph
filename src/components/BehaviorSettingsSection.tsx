import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/I18nContext.tsx';
import type { ProjectSummary } from '../domain/workspace.ts';
import { BEHAVIOR_API_PATH, WORKSPACE_API_PATHS, type BehaviorInfo, type BehaviorSettings } from '../sse/protocol.ts';
import { requestJson, sendJson } from '../sse/http.ts';
import { showToast } from './CopyIdsMenu.tsx';

type CountKey = 'autoPokeMinutes' | 'nextStepAskMinutes' | 'presetExtractHours';
const COUNTS: readonly CountKey[] = ['autoPokeMinutes', 'nextStepAskMinutes', 'presetExtractHours'];
const MODES: readonly BehaviorSettings['invariantsMode'][] = ['off', 'warn', 'enforce'];

/** What the server does on its own, applied without a restart. A setting fixed by an environment variable says which one. */
export function BehaviorSettingsSection() {
  const { t } = useI18n();
  const s = t.settings.behavior;
  const [info, setInfo] = useState<BehaviorInfo | null>(null);
  // Numbers being typed; saved when the field loses focus.
  const [drafts, setDrafts] = useState<Partial<Record<CountKey, string>>>({});
  const [saving, setSaving] = useState(false);
  const [projects, setProjects] = useState<readonly ProjectSummary[]>([]);

  useEffect(() => {
    let live = true;
    requestJson<BehaviorInfo>(BEHAVIOR_API_PATH)
      .then((next) => live && setInfo(next))
      .catch(() => {});
    requestJson<{ projects: ProjectSummary[] }>(WORKSPACE_API_PATHS.projects)
      .then((res) => live && setProjects(res.projects.filter((p) => !p.archived)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (!info) return null;

  const save = (input: Partial<BehaviorSettings>) => {
    setSaving(true);
    sendJson<BehaviorInfo>('PUT', BEHAVIOR_API_PATH, input)
      .then((next) => {
        setInfo(next);
        showToast(s.saved);
      })
      .catch((error: unknown) => showToast(`${s.saveFailed}: ${error instanceof Error ? error.message : String(error)}`, 'error'))
      .finally(() => {
        setSaving(false);
        setDrafts({});
      });
  };

  const commit = (key: CountKey) => {
    const raw = drafts[key];
    // Disabling the fieldset while saving can blur the field after Enter; that blur must not save again.
    if (raw === undefined || saving) return;
    const value = Number(raw);
    if (raw.trim() === '' || !Number.isInteger(value) || value < 0) {
      setDrafts(({ [key]: _, ...rest }) => rest);
      showToast(s.wholeNumber, 'error');
      return;
    }
    if (value === info[key]) return setDrafts(({ [key]: _, ...rest }) => rest);
    save({ [key]: value });
  };

  const lockedNote = (key: keyof BehaviorSettings) => {
    const env = info.locked[key];
    return env ? <p className="settings-note">{s.locked.replace('{env}', env)}</p> : null;
  };

  return (
    <section className="settings-section" aria-label={s.section}>
      <h3 className="settings-section-title is-cased">{s.section}</h3>
      <p className="settings-note">{s.description}</p>
      <fieldset className="settings-quick-task-fields settings-pr-gate" disabled={saving || !info.canEdit}>
        {COUNTS.map((key) => (
          <div key={key}>
            <label className="settings-row">
              <span className="settings-row-label">{s[key].label}</span>
              <input
                className="settings-quick-input settings-behavior-number"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={drafts[key] ?? String(info[key])}
                disabled={info.locked[key] !== undefined}
                onChange={(e) => setDrafts({ ...drafts, [key]: e.target.value })}
                onBlur={() => commit(key)}
                onKeyDown={(e) => e.key === 'Enter' && commit(key)}
              />
            </label>
            <p className="settings-note">{s[key].help}</p>
            {lockedNote(key)}
          </div>
        ))}
        <div>
          <label className="settings-row">
            <span className="settings-row-label">{s.invariantsMode.label}</span>
            <select
              className="settings-quick-input settings-behavior-number"
              value={info.invariantsMode}
              disabled={info.locked.invariantsMode !== undefined}
              onChange={(e) => save({ invariantsMode: e.target.value as BehaviorSettings['invariantsMode'] })}
            >
              {MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {s.invariantsMode.modes[mode]}
                </option>
              ))}
            </select>
          </label>
          <p className="settings-note">{s.invariantsMode.help}</p>
          {lockedNote('invariantsMode')}
        </div>
        <div>
          <label className="settings-row">
            <span className="settings-row-label">{s.resourceKpiProject.label}</span>
            <select
              className="settings-quick-input settings-behavior-number"
              value={info.resourceKpiProject}
              disabled={info.locked.resourceKpiProject !== undefined}
              onChange={(e) => save({ resourceKpiProject: e.target.value })}
            >
              <option value="">{s.resourceKpiProject.none}</option>
              {/* A project archived after it was picked stays listed, so the select shows what is saved. */}
              {(projects.some((p) => p.id === info.resourceKpiProject) || !info.resourceKpiProject ? projects : [...projects, { id: info.resourceKpiProject, name: info.resourceKpiProject }]).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <p className="settings-note">{s.resourceKpiProject.help}</p>
          {lockedNote('resourceKpiProject')}
        </div>
      </fieldset>
      {!info.canEdit && <p className="settings-note">{s.readOnly}</p>}
    </section>
  );
}
