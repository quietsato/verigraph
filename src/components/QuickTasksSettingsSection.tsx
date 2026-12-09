import { useEffect, useState, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { QUICK_TASK_LIMIT, type QuickTask } from '../domain/quickTasks.ts';
import type { HerdrTarget, ProjectSummary } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { requestJson } from '../sse/http.ts';
import { HERDR_API_PATH, WORKSPACE_API_PATHS, type HerdrSettingsInfo, type LaunchChoice } from '../sse/protocol.ts';
import { useQuickTasks } from '../sse/useQuickTasks.ts';
import { showToast } from './CopyIdsMenu.tsx';
import { SettingSwitch } from './SettingSwitch.tsx';

const MODELS: readonly LaunchChoice[] = ['sonnet', 'opus', 'fable', 'antigravity'];

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="settings-row">
    <span className="settings-row-label">{label}</span>
    {children}
  </label>
);

/**
 * The user's quick tasks as one editable list, saved together. A task is
 * turned off instead of removed, so what it was set up to do stays at hand.
 */
export function QuickTasksSettingsSection() {
  const { t } = useI18n();
  const s = t.settings.quickTasks;
  const { info, save } = useQuickTasks();
  const [draft, setDraft] = useState<QuickTask[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [projects, setProjects] = useState<readonly ProjectSummary[]>([]);
  const [targets, setTargets] = useState<readonly HerdrTarget[]>([]);

  useEffect(() => {
    let live = true;
    requestJson<{ projects: ProjectSummary[] }>(WORKSPACE_API_PATHS.projects).then((res) => live && setProjects(res.projects.filter((p) => !p.archived)), () => {});
    // Only servers sending is on for can start an agent, as in the launch form.
    requestJson<HerdrSettingsInfo>(HERDR_API_PATH).then((res) => live && setTargets(res.targets.filter((target) => res.send.includes(target.id))), () => {});
    return () => {
      live = false;
    };
  }, []);

  // A server without the route, such as the scenario server in tests.
  if (!info) return null;
  const tasks = draft ?? info.tasks;
  const locked = !info.canEdit;
  const change = (id: string, patch: Partial<QuickTask>) => setDraft(tasks.map((task) => (task.id === id ? { ...task, ...patch } : task)));
  const add = () =>
    setDraft([
      ...tasks,
      {
        id: crypto.randomUUID(),
        name: s.defaultName,
        input: 'pr',
        repo: '',
        prompt: s.defaultPrompt,
        title: 'Review #{{pr.number}}',
        projectId: projects[0]?.id ?? '',
        target: targets[0]?.id ?? '',
        cwd: '',
        worktree: true,
        enabled: true,
        launches: 0,
      },
    ]);
  // What the server would refuse, so Save stays off instead of answering with a schema error.
  const complete = tasks.every(
    (task) => [task.name, task.title, task.prompt, task.projectId, task.target, task.cwd].every((value) => value.trim()) && (task.input !== 'pr' || /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(task.repo)),
  );
  const submit = () => {
    if (!draft) return;
    setSaving(true);
    save(draft)
      .then(
        () => {
          setDraft(null);
          showToast(s.saved);
        },
        (error: unknown) => showToast(`${s.saveFailed}: ${error instanceof Error ? error.message : String(error)}`, 'error'),
      )
      .finally(() => setSaving(false));
  };

  return (
    <section className="settings-section" aria-label={s.section}>
      <h3 className="settings-section-title is-cased">{s.section}</h3>
      <p className="settings-note">{s.description}</p>
      {tasks.map((task) => (
        <details key={task.id} className="settings-quick-task" open={draft !== null && !info.tasks.some((saved) => saved.id === task.id)}>
          <summary>
            <span className={`settings-quick-task-name${task.enabled ? '' : ' is-off'}`}>{task.name}</span>
            <span className="settings-note">{t.workspace.quickTask.launches(task.launches)}</span>
          </summary>
          <fieldset className="settings-quick-task-fields" disabled={locked || saving}>
            <SettingSwitch label={s.enabled} checked={task.enabled} onChange={(enabled) => change(task.id, { enabled })} />
            <Field label={s.name}>
              <input className="settings-quick-input" value={task.name} maxLength={60} onChange={(e) => change(task.id, { name: e.target.value })} />
            </Field>
            <Field label={s.input}>
              <select className="settings-quick-input" value={task.input} onChange={(e) => change(task.id, e.target.value === 'pr' ? { input: 'pr' } : { input: 'none', repo: '' })}>
                <option value="pr">{s.inputs.pr}</option>
                <option value="none">{s.inputs.none}</option>
              </select>
            </Field>
            {task.input === 'pr' && (
              <Field label={s.repo}>
                <input className="settings-quick-input" value={task.repo} placeholder="owner/name" spellCheck={false} onChange={(e) => change(task.id, { repo: e.target.value.trim() })} />
              </Field>
            )}
            <Field label={s.title}>
              <input className="settings-quick-input" value={task.title} maxLength={200} onChange={(e) => change(task.id, { title: e.target.value })} />
            </Field>
            <p className="settings-note">{s.variables}</p>
            <Field label={s.prompt}>
              <textarea className="settings-quick-input" rows={4} value={task.prompt} maxLength={4000} onChange={(e) => change(task.id, { prompt: e.target.value })} />
            </Field>
            <p className="settings-note">{s.variables}</p>
            <Field label={s.project}>
              <select className="settings-quick-input" value={task.projectId} onChange={(e) => change(task.id, { projectId: e.target.value })}>
                {/* Keeps a project or server that is gone selectable, so opening the form does not silently change the task. */}
                {!projects.some((p) => p.id === task.projectId) && <option value={task.projectId}>{task.projectId}</option>}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t.herdr.launchTarget}>
              <select className="settings-quick-input" value={task.target} onChange={(e) => change(task.id, { target: e.target.value })}>
                {!targets.some((target) => target.id === task.target) && <option value={task.target}>{task.target}</option>}
                {targets.map((target) => (
                  <option key={target.id} value={target.id}>
                    {target.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t.herdr.launchDir}>
              <input className="settings-quick-input" value={task.cwd} placeholder={t.herdr.launchDirPlaceholder} spellCheck={false} onChange={(e) => change(task.id, { cwd: e.target.value })} />
            </Field>
            <SettingSwitch label={t.herdr.launchWorktree} checked={task.worktree} onChange={(worktree) => change(task.id, { worktree })} />
            <Field label={t.herdr.launchModel}>
              <select
                className="settings-quick-input"
                value={task.model ?? ''}
                onChange={(e) => {
                  const { model: _, ...rest } = task;
                  setDraft(tasks.map((other) => (other.id === task.id ? { ...rest, ...(e.target.value ? { model: e.target.value as LaunchChoice } : {}) } : other)));
                }}
              >
                <option value="">{s.modelDefault}</option>
                {MODELS.map((model) => (
                  <option key={model} value={model}>
                    {t.herdr.launchModels[model]}
                  </option>
                ))}
              </select>
            </Field>
          </fieldset>
        </details>
      ))}
      {locked ? (
        <p className="settings-note">{s.readOnly}</p>
      ) : (
        <div className="settings-quick-actions">
          <button type="button" className="btn" onClick={add} disabled={tasks.length >= QUICK_TASK_LIMIT || saving}>
            <Plus className="icon-xs" aria-hidden />
            {s.add}
          </button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={!draft || !complete || saving} aria-busy={saving}>
            {s.save}
          </button>
        </div>
      )}
    </section>
  );
}
