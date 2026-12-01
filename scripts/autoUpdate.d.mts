export const DEFAULT_UPDATE_INTERVAL_MS: number;

export type ExecFn = (cmd: string, args: string[], options?: { cwd?: string; env?: NodeJS.ProcessEnv }) => Promise<string>;

export function defaultExec(cmd: string, args: string[], options?: { cwd?: string; env?: NodeJS.ProcessEnv }): Promise<string>;

export function parseGithubRepo(remoteUrl: string): string | null;

export function resolveUpdateConfig(env?: NodeJS.ProcessEnv): { enabled: boolean; intervalMs: number };

export function shortSha(sha: string): string;

export type UpdateCheckResult =
  | { status: 'up_to_date'; localSha: string; remoteSha: string; repo: string; branch: string }
  | { status: 'dirty'; localSha: string; remoteSha: string; repo: string; branch: string }
  | { status: 'updated'; fromSha: string; toSha: string; repo: string; branch: string; installedDeps: boolean }
  | { status: 'skipped'; reason: 'detached_head' | 'non_github_remote'; remoteUrl?: string }
  | {
      status: 'error';
      reason: 'git_failed' | 'gh_failed' | 'invalid_remote_sha' | 'pull_failed' | 'install_failed';
      message: string;
      repo?: string;
      branch?: string;
      localSha?: string;
      remoteSha?: string;
      fromSha?: string;
      toSha?: string;
    };

export function checkAndUpdate(options?: {
  cwd?: string;
  exec?: ExecFn;
  remote?: string;
  branch?: string;
}): Promise<UpdateCheckResult>;
