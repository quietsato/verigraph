import { useState, type FormEvent } from 'react';
import { CornerDownLeft, Zap } from 'lucide-react';
import { fillTemplate, matchPrTask, parsePrInput, promptVars, quickTaskVars } from '../domain/quickTasks.ts';
import { isArchived, slugifyId } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { postJson, requestJson } from '../sse/http.ts';
import { GITHUB_LINK_STATUS_PATH, workspacePaths, type GithubLinkStatusResponse, type LaunchAgentRequest, type LaunchAgentResponse } from '../sse/protocol.ts';
import { useQuickTasks } from '../sse/useQuickTasks.ts';
import type { WorkspacesResult } from '../sse/useWorkspaces.ts';
import { showToast } from './CopyIdsMenu.tsx';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Starts the quick task a pasted pull request link belongs to: makes the
 * investigation, with the task's request as its objective, and launches the
 * agent with the task's settings, without asking. Shown only while a task
 * takes pull requests.
 */
export function QuickTaskInput({ workspaces }: { workspaces: WorkspacesResult }) {
  const { t } = useI18n();
  const copy = t.workspace.quickTask;
  const { info, save } = useQuickTasks();
  const [value, setValue] = useState('');
  const [pending, setPending] = useState(false);
  const tasks = info?.tasks ?? [];
  if (!tasks.some((task) => task.enabled && task.input === 'pr')) return null;

  const start = async (): Promise<boolean> => {
    const pr = parsePrInput(value);
    if (!pr) return showToast(copy.notPr, 'error'), false;
    const match = matchPrTask(tasks, pr);
    if ('error' in match) return showToast(match.error === 'ambiguous' ? copy.ambiguous : copy.noTask(pr.repo ?? `#${pr.number}`), 'error'), false;
    const { task, repo } = match;
    const project = workspaces.snapshot?.projects.find((p) => p.id === task.projectId);
    if (!project) return showToast(copy.noProject(task.projectId), 'error'), false;

    const url = `https://github.com/${repo}/pull/${pr.number}`;
    // Without a token or GitHub the title is just the number: the task still starts.
    const prTitle = await requestJson<GithubLinkStatusResponse>(GITHUB_LINK_STATUS_PATH, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [url] }),
    }).then((res) => res.states[url]?.title, () => undefined);
    const vars = quickTaskVars(new Date(), { repo, number: pr.number, title: prTitle });
    const title = fillTemplate(task.title, vars).trim();

    // An investigation's id comes from its title, so one this pull request started begins with the title's part
    // before the pull request's own title, whatever that title was then and whatever suffix made the id unique.
    // ponytail: two repositories with the same title pattern in one project share ids; add the repository to the pattern then.
    const base = slugifyId(fillTemplate(task.title, { ...vars, 'pr.title': '' }), '');
    const existing = base.includes(String(pr.number))
      ? project.investigations.find((inv) => (inv.id === base || inv.id.startsWith(`${base}-`)) && inv.status === 'active' && !isArchived(project, inv))
      : undefined;
    if (existing) {
      workspaces.actions.select({ projectId: project.id, investigationId: existing.id });
      showToast(copy.opened);
      return true;
    }
    const created = await workspaces.actions.createInvestigation(project.id, fillTemplate(task.prompt, promptVars(vars)), t.agentRequest.objectiveFromTextAsk, title);
    if (!created) return false;
    try {
      const request: LaunchAgentRequest = { target: task.target, cwd: task.cwd, worktree: task.worktree, ...(task.model ? { model: task.model } : {}) };
      const launched = await postJson<LaunchAgentResponse>(workspacePaths.launchAgent(project.id, created.id), request);
      showToast(t.herdr.launched(launched.name, launched.blocked));
      // ponytail: counts on the client, so two tabs starting at once lose one; move to the server if the number ever matters.
      void save(tasks.map((other) => (other.id === task.id ? { ...other, launches: other.launches + 1 } : other))).catch(() => {});
    } catch (error) {
      // The investigation stays, so its menu can start the agent once the cause is fixed.
      showToast(`${copy.launchFailed}: ${message(error)}`, 'error');
    }
    return true;
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim() || pending) return;
    setPending(true);
    void start()
      .then((ok) => ok && setValue(''))
      .finally(() => setPending(false));
  };

  return (
    <form className="ws-create ws-quick-task" onSubmit={submit}>
      <Zap className="icon-xs ws-quick-task-icon" aria-hidden />
      <input value={value} placeholder={copy.placeholder} aria-label={copy.placeholder} disabled={pending} autoComplete="off" spellCheck={false} onChange={(e) => setValue(e.target.value)} />
      <button type="submit" className="btn ws-create-submit" aria-label={copy.start} title={copy.start} disabled={pending || !value.trim()}>
        <CornerDownLeft className="icon-xs" aria-hidden />
      </button>
    </form>
  );
}
