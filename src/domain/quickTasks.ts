import { githubLinkKey, type LaunchChoice } from '../sse/protocol.ts';

/**
 * A saved way to start an agent on a small, recurring job, such as reviewing
 * a pull request: what to ask for and how to launch, so pasting a link is
 * the whole request. One list per user, kept with the workspace like the
 * presets, because the paths and servers in it belong to one person's machine.
 */
export interface QuickTask {
  id: string;
  name: string;
  /** What the user gives to start it: nothing, or a GitHub pull request. */
  input: 'none' | 'pr';
  /** `owner/name` of the repository whose pull requests start it; empty for `none`. */
  repo: string;
  /** The objective of the new investigation; `{{pr.number}}` and the like are filled in. */
  prompt: string;
  /** The title of the new investigation, filled in the same way. */
  title: string;
  /** The project the investigation is made in. */
  projectId: string;
  /** The herdr server, repository path, worktree choice and model of the launch form. */
  target: string;
  cwd: string;
  worktree: boolean;
  /** Absent keeps claude's default model. */
  model?: LaunchChoice;
  enabled: boolean;
  /** How many times it was started, to see which ones earn their place. */
  launches: number;
}

export const QUICK_TASK_LIMIT = 50;

/** Replaces each `{{name}}` that `vars` knows; unknown ones stay, so a typo is visible in the result. */
export const fillTemplate = (text: string, vars: Readonly<Record<string, string>>): string =>
  text.replace(/\{\{\s*([a-z.]+)\s*\}\}/g, (whole, name: string) => vars[name] ?? whole);

export interface PrInput {
  /** `owner/name`, lowercased; absent when only a number was given. */
  repo?: string;
  number: number;
}

/** A github.com pull request link, or a bare `#44` or `44`; null for anything else. */
export function parsePrInput(raw: string): PrInput | null {
  const text = raw.trim();
  const bare = /^#?(\d{1,9})$/.exec(text);
  if (bare) return { number: Number(bare[1]) };
  if (!/\/pull\/\d/.test(text)) return null;
  const key = githubLinkKey(text);
  if (!key) return null;
  const [repo, number] = key.split('#') as [string, string];
  return { repo, number: Number(number) };
}

export type PrTaskMatch = { task: QuickTask; repo: string } | { error: 'none' | 'ambiguous' };

/**
 * The enabled task a pull request starts: the one for its repository, or for
 * a bare number the only one there is, since a number alone names no repository.
 */
export function matchPrTask(tasks: readonly QuickTask[], pr: PrInput): PrTaskMatch {
  const candidates = tasks.filter((t) => t.enabled && t.input === 'pr' && (pr.repo === undefined || t.repo.toLowerCase() === pr.repo));
  if (candidates.length === 0) return { error: 'none' };
  if (candidates.length > 1) return { error: 'ambiguous' };
  return { task: candidates[0]!, repo: candidates[0]!.repo };
}

/**
 * The values a task's title and instructions can use. A pull request's own title is left out on purpose:
 * its author can be anyone, and both texts end up where an agent reads them.
 */
export function quickTaskVars(now: Date, pr?: { repo: string; number: number }): Record<string, string> {
  const date = `${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}`;
  if (!pr) return { date };
  return { date, 'pr.number': String(pr.number), 'pr.url': `https://github.com/${pr.repo}/pull/${pr.number}` };
}
