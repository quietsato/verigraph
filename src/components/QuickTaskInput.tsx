import { useState, type FormEvent } from 'react';
import { CornerDownLeft, Play, Zap } from 'lucide-react';
import { fillTemplate, matchPrTask, parsePrInput, quickTaskVars, type QuickTask } from '../domain/quickTasks.ts';
import { isArchived, slugifyId } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { postJson } from '../sse/http.ts';
import { workspacePaths, type LaunchAgentRequest, type LaunchAgentResponse } from '../sse/protocol.ts';
import { useQuickTasks } from '../sse/useQuickTasks.ts';
import type { WorkspacesResult } from '../sse/useWorkspaces.ts';
import { showToast } from './CopyIdsMenu.tsx';
import { launchOutcome, recordLaunch, startedOutcome } from './AgentPicker.tsx';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Starts a quick task, from a pasted pull request link or, for a task that
 * takes no input, from its button: makes the investigation, with the task's
 * request as its objective, and launches the agent with the task's settings,
 * without asking. The field shows only while a task takes pull requests.
 */
/** Marks the PR form's submit in `pending`; task ids never collide with it. */
const SUBMIT = '';

export function QuickTaskInput({ workspaces }: { workspaces: WorkspacesResult }) {
  const { t } = useI18n();
  const copy = t.workspace.quickTask;
  const { info, save } = useQuickTasks();
  const [value, setValue] = useState('');
  // Which button started the request: the PR form's submit or a task's id. Every button waits, only that one spins.
  const [pending, setPending] = useState<string | null>(null);
  const tasks = info?.tasks ?? [];
  const takesPr = tasks.some((task) => task.enabled && task.input === 'pr');
  const buttons = tasks.filter((task) => task.enabled && task.input === 'none');
  if (!takesPr && buttons.length === 0) return null;

  const run = async (task: QuickTask, pr?: { repo: string; number: number }): Promise<boolean> => {
    const project = workspaces.snapshot?.projects.find((p) => p.id === task.projectId);
    if (!project) return showToast(copy.noProject(task.projectId), 'error'), false;

    const vars = quickTaskVars(new Date(), pr);
    const title = fillTemplate(task.title, vars).trim();

    // An investigation's id comes from its title, so one this task started has this id, or it with a suffix that made it unique.
    // A task without input finds the one it started the same way, so a second press does not start a second agent.
    // ponytail: two repositories with the same title pattern in one project share ids; add the repository to the pattern then.
    const base = slugifyId(title, '');
    // A title without letters or digits gets a random id, which says nothing about what started it.
    const existing = (pr ? base.includes(String(pr.number)) : /[a-z0-9]/i.test(title))
      ? project.investigations.find((inv) => (inv.id === base || inv.id.startsWith(`${base}-`)) && inv.status === 'active' && !isArchived(project, inv))
      : undefined;
    if (existing) {
      workspaces.actions.select({ projectId: project.id, investigationId: existing.id });
      showToast(copy.opened);
      return true;
    }
    const created = await workspaces.actions.createInvestigation(project.id, fillTemplate(task.prompt, vars), t.agentRequest.objectiveFromTextAsk, title);
    if (!created) return false;
    const record = { projectId: project.id, investigationId: created.id, via: 'quick-task' } as const;
    try {
      const request: LaunchAgentRequest = { target: task.target, cwd: task.cwd, worktree: task.worktree, ...(task.model ? { model: task.model } : {}) };
      const launched = await postJson<LaunchAgentResponse>(workspacePaths.launchAgent(project.id, created.id), request);
      recordLaunch({ ...record, outcome: startedOutcome(launched) });
      showToast(t.herdr.launched(launched.name, launched.blocked));
      // ponytail: counts on the client, so two tabs starting at once lose one; move to the server if the number ever matters.
      void save(tasks.map((other) => (other.id === task.id ? { ...other, launches: other.launches + 1 } : other))).catch(() => {});
    } catch (error) {
      // The investigation stays, so its menu can start the agent once the cause is fixed.
      recordLaunch({ ...record, outcome: launchOutcome(error) });
      showToast(`${copy.launchFailed}: ${message(error)}`, 'error');
    }
    return true;
  };

  const startPr = async (): Promise<boolean> => {
    const pr = parsePrInput(value);
    if (!pr) return showToast(copy.notPr, 'error'), false;
    const match = matchPrTask(tasks, pr);
    if ('error' in match) return showToast(match.error === 'ambiguous' ? copy.ambiguous : copy.noTask(pr.repo ?? `#${pr.number}`), 'error'), false;
    return run(match.task, { repo: match.repo, number: pr.number });
  };

  const press = (task: QuickTask) => {
    if (pending !== null) return;
    setPending(task.id);
    void run(task).finally(() => setPending(null));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim() || pending !== null) return;
    setPending(SUBMIT);
    void startPr()
      .then((ok) => ok && setValue(''))
      .finally(() => setPending(null));
  };

  return (
    <div className="ws-quick-task">
      {takesPr && (
        <form className="ws-create" onSubmit={submit}>
          <Zap className="icon-xs ws-quick-task-icon" aria-hidden />
          <input value={value} placeholder={copy.placeholder} aria-label={copy.placeholder} disabled={pending !== null} autoComplete="off" spellCheck={false} onChange={(e) => setValue(e.target.value)} />
          <button type="submit" className="btn ws-create-submit" aria-label={copy.start} title={copy.start} disabled={pending !== null || !value.trim()} aria-busy={pending === SUBMIT}>
            <CornerDownLeft className="icon-xs" aria-hidden />
          </button>
        </form>
      )}
      {buttons.length > 0 && (
        <div className="ws-quick-task-buttons">
          {buttons.map((task) => (
            <button key={task.id} type="button" className="btn ws-quick-task-btn" disabled={pending !== null} aria-busy={pending === task.id} onClick={() => press(task)}>
              <Play className="icon-xs" aria-hidden />
              {task.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
