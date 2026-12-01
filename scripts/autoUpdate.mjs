// Core GitHub auto-update logic for Verigraph's dev/MCP server supervisor.
//
// Uses the `gh` CLI to inspect the latest commit SHA on the tracked branch,
// verifies the working tree is clean, fast-forward pulls when behind, and
// runs `npm install` if package manifests changed. Purely dependency-injected
// on `exec` so every branch is unit-tested without touching real git/network.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_UPDATE_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
const SHA_RE = /^[0-9a-f]{40}$/i;

/**
 * Default command runner wrapping `execFile` (no shell interpolation).
 * Returns trimmed stdout; throws an Error with stderr details on non-zero exit.
 */
export async function defaultExec(cmd, args, options = {}) {
  const { stdout } = await execFileAsync(cmd, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    maxBuffer: 10 * 1024 * 1024,
  });
  return stdout.trim();
}

/**
 * Extracts `owner/repo` from a GitHub HTTPS or SSH remote URL, or returns null
 * for non-GitHub remotes.
 */
export function parseGithubRepo(remoteUrl) {
  if (typeof remoteUrl !== 'string') return null;
  const trimmed = remoteUrl.trim();
  const patterns = [
    /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i,
    /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i,
    /^ssh:\/\/git@github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i,
  ];
  for (const re of patterns) {
    const match = re.exec(trimmed);
    if (match) return `${match[1]}/${match[2]}`;
  }
  return null;
}

/**
 * Parses `VERIGRAPH_UPDATE_INTERVAL_MS` / `VERIGRAPH_AUTO_UPDATE` env vars.
 * Returns `{ enabled, intervalMs }`.
 */
export function resolveUpdateConfig(env = process.env) {
  const flag = (env.VERIGRAPH_AUTO_UPDATE ?? '').trim().toLowerCase();
  const enabled = flag !== '0' && flag !== 'false' && flag !== 'off';
  const rawMs = Number(env.VERIGRAPH_UPDATE_INTERVAL_MS);
  const intervalMs =
    Number.isFinite(rawMs) && rawMs >= 10_000 ? Math.floor(rawMs) : DEFAULT_UPDATE_INTERVAL_MS;
  return { enabled, intervalMs };
}

/** Short 7-char SHA for logs. */
export const shortSha = (sha) => (typeof sha === 'string' ? sha.slice(0, 7) : '');

/**
 * Checks GitHub via `gh api` for a newer commit on the current branch and, if
 * behind and the working tree is clean, fast-forward pulls and installs deps
 * when `package.json` or `package-lock.json` changed.
 */
export async function checkAndUpdate({
  cwd = process.cwd(),
  exec = defaultExec,
  remote = 'origin',
  branch: explicitBranch,
} = {}) {
  const run = (cmd, args) => exec(cmd, args, { cwd });

  let branch = explicitBranch;
  if (!branch) {
    try {
      branch = await run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
    } catch (error) {
      return { status: 'error', reason: 'git_failed', message: errorMessage(error) };
    }
  }
  if (!branch || branch === 'HEAD') {
    return { status: 'skipped', reason: 'detached_head' };
  }

  let remoteUrl;
  try {
    remoteUrl = await run('git', ['remote', 'get-url', remote]);
  } catch (error) {
    return { status: 'error', reason: 'git_failed', message: errorMessage(error) };
  }

  const repo = parseGithubRepo(remoteUrl);
  if (!repo) {
    return { status: 'skipped', reason: 'non_github_remote', remoteUrl };
  }

  let localSha;
  try {
    localSha = await run('git', ['rev-parse', 'HEAD']);
  } catch (error) {
    return { status: 'error', reason: 'git_failed', message: errorMessage(error) };
  }

  let remoteSha;
  try {
    remoteSha = await run('gh', ['api', `repos/${repo}/commits/${branch}`, '--jq', '.sha']);
  } catch (error) {
    return { status: 'error', reason: 'gh_failed', message: errorMessage(error), repo, branch };
  }

  if (!SHA_RE.test(remoteSha)) {
    return {
      status: 'error',
      reason: 'invalid_remote_sha',
      message: `Unexpected SHA from gh: ${remoteSha.slice(0, 40)}`,
      repo,
      branch,
    };
  }

  if (remoteSha.toLowerCase() === localSha.toLowerCase()) {
    return { status: 'up_to_date', localSha, remoteSha, repo, branch };
  }

  // Never clobber uncommitted local edits.
  let porcelain;
  try {
    porcelain = await run('git', ['status', '--porcelain']);
  } catch (error) {
    return { status: 'error', reason: 'git_failed', message: errorMessage(error) };
  }
  if (porcelain.length > 0) {
    return { status: 'dirty', localSha, remoteSha, repo, branch };
  }

  try {
    await run('git', ['pull', '--ff-only', remote, branch]);
  } catch (error) {
    return { status: 'error', reason: 'pull_failed', message: errorMessage(error), localSha, remoteSha, repo, branch };
  }

  let newSha = remoteSha;
  try {
    newSha = await run('git', ['rev-parse', 'HEAD']);
  } catch {
    // Keep remoteSha as fallback.
  }

  let installedDeps = false;
  try {
    const changed = await run('git', ['diff', '--name-only', `${localSha}..${newSha}`]);
    const files = changed.split(/\r?\n/).filter(Boolean);
    if (files.some((f) => f === 'package.json' || f === 'package-lock.json')) {
      await run('npm', ['install']);
      installedDeps = true;
    }
  } catch (error) {
    return {
      status: 'error',
      reason: 'install_failed',
      message: errorMessage(error),
      fromSha: localSha,
      toSha: newSha,
      repo,
      branch,
    };
  }

  return { status: 'updated', fromSha: localSha, toSha: newSha, repo, branch, installedDeps };
}

function errorMessage(error) {
  if (!error) return 'unknown error';
  const stderr = typeof error.stderr === 'string' ? error.stderr.trim() : '';
  if (stderr) return stderr.split(/\r?\n/)[0];
  return error instanceof Error ? error.message : String(error);
}
