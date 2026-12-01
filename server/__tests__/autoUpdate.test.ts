import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UPDATE_INTERVAL_MS,
  checkAndUpdate,
  parseGithubRepo,
  resolveUpdateConfig,
} from '../../scripts/autoUpdate.mjs';

const SHA_OLD = '1111111111111111111111111111111111111111';
const SHA_NEW = '2222222222222222222222222222222222222222';

function mockExec(handlers: Record<string, string | (() => string | Promise<string>)>) {
  const calls: string[] = [];
  const exec = async (cmd: string, args: string[]) => {
    const key = `${cmd} ${args.join(' ')}`;
    calls.push(key);
    const handler = handlers[key];
    if (handler === undefined) throw new Error(`unexpected command: ${key}`);
    return typeof handler === 'function' ? await handler() : handler;
  };
  return { exec, calls };
}

describe('parseGithubRepo', () => {
  it('parses HTTPS and SSH GitHub URLs', () => {
    expect(parseGithubRepo('https://github.com/quietsato/verigraph.git')).toBe('quietsato/verigraph');
    expect(parseGithubRepo('https://github.com/quietsato/verigraph')).toBe('quietsato/verigraph');
    expect(parseGithubRepo('git@github.com:quietsato/verigraph.git')).toBe('quietsato/verigraph');
    expect(parseGithubRepo('ssh://git@github.com/quietsato/verigraph.git')).toBe('quietsato/verigraph');
    expect(parseGithubRepo('https://gitlab.com/org/repo.git')).toBeNull();
  });
});

describe('resolveUpdateConfig', () => {
  it('defaults to enabled every 1 hour and respects env overrides', () => {
    expect(resolveUpdateConfig({})).toEqual({ enabled: true, intervalMs: DEFAULT_UPDATE_INTERVAL_MS });
    expect(resolveUpdateConfig({ VERIGRAPH_AUTO_UPDATE: '0' }).enabled).toBe(false);
    expect(resolveUpdateConfig({ VERIGRAPH_AUTO_UPDATE: 'false' }).enabled).toBe(false);
    expect(resolveUpdateConfig({ VERIGRAPH_UPDATE_INTERVAL_MS: '60000' }).intervalMs).toBe(60_000);
    expect(resolveUpdateConfig({ VERIGRAPH_UPDATE_INTERVAL_MS: '500' }).intervalMs).toBe(DEFAULT_UPDATE_INTERVAL_MS);
  });
});

describe('checkAndUpdate', () => {
  it('returns up_to_date without pulling when local HEAD matches GitHub', async () => {
    const { exec, calls } = mockExec({
      'git rev-parse --abbrev-ref HEAD': 'main',
      'git remote get-url origin': 'https://github.com/quietsato/verigraph.git',
      'git rev-parse HEAD': SHA_OLD,
      'gh api repos/quietsato/verigraph/commits/main --jq .sha': SHA_OLD,
    });
    const res = await checkAndUpdate({ exec });
    expect(res).toEqual({
      status: 'up_to_date',
      localSha: SHA_OLD,
      remoteSha: SHA_OLD,
      repo: 'quietsato/verigraph',
      branch: 'main',
    });
    expect(calls.some((c) => c.startsWith('git pull'))).toBe(false);
  });

  it('skips safely when working tree has uncommitted changes', async () => {
    const { exec, calls } = mockExec({
      'git rev-parse --abbrev-ref HEAD': 'main',
      'git remote get-url origin': 'https://github.com/quietsato/verigraph.git',
      'git rev-parse HEAD': SHA_OLD,
      'gh api repos/quietsato/verigraph/commits/main --jq .sha': SHA_NEW,
      'git status --porcelain': ' M src/App.tsx',
    });
    const res = await checkAndUpdate({ exec });
    expect(res.status).toBe('dirty');
    expect(calls.some((c) => c.startsWith('git pull'))).toBe(false);
  });

  it('fast-forward pulls when clean and skips npm install when manifests are unchanged', async () => {
    let head = SHA_OLD;
    const { exec, calls } = mockExec({
      'git rev-parse --abbrev-ref HEAD': 'main',
      'git remote get-url origin': 'git@github.com:quietsato/verigraph.git',
      'git rev-parse HEAD': () => head,
      'gh api repos/quietsato/verigraph/commits/main --jq .sha': SHA_NEW,
      'git status --porcelain': '',
      'git pull --ff-only origin main': () => {
        head = SHA_NEW;
        return 'Fast-forward';
      },
      [`git diff --name-only ${SHA_OLD}..${SHA_NEW}`]: 'src/App.tsx\nserver/mcpHandler.ts',
    });
    const res = await checkAndUpdate({ exec });
    expect(res).toEqual({
      status: 'updated',
      fromSha: SHA_OLD,
      toSha: SHA_NEW,
      repo: 'quietsato/verigraph',
      branch: 'main',
      installedDeps: false,
    });
    expect(calls.some((c) => c === 'npm install')).toBe(false);
  });

  it('runs npm install when package.json or package-lock.json changed', async () => {
    let head = SHA_OLD;
    const { exec, calls } = mockExec({
      'git rev-parse --abbrev-ref HEAD': 'main',
      'git remote get-url origin': 'https://github.com/quietsato/verigraph',
      'git rev-parse HEAD': () => head,
      'gh api repos/quietsato/verigraph/commits/main --jq .sha': SHA_NEW,
      'git status --porcelain': '',
      'git pull --ff-only origin main': () => {
        head = SHA_NEW;
        return 'Fast-forward';
      },
      [`git diff --name-only ${SHA_OLD}..${SHA_NEW}`]: 'package.json\npackage-lock.json',
      'npm install': 'added 1 package',
    });
    const res = await checkAndUpdate({ exec });
    expect(res).toMatchObject({ status: 'updated', installedDeps: true });
    expect(calls).toContain('npm install');
  });

  it('reports gh_failed gracefully when gh CLI errors', async () => {
    const { exec } = mockExec({
      'git rev-parse --abbrev-ref HEAD': 'main',
      'git remote get-url origin': 'https://github.com/quietsato/verigraph',
      'git rev-parse HEAD': SHA_OLD,
      'gh api repos/quietsato/verigraph/commits/main --jq .sha': () => {
        throw new Error('gh not logged in');
      },
    });
    const res = await checkAndUpdate({ exec });
    expect(res).toMatchObject({ status: 'error', reason: 'gh_failed' });
  });

  it('skips on detached HEAD', async () => {
    const { exec } = mockExec({
      'git rev-parse --abbrev-ref HEAD': 'HEAD',
    });
    const res = await checkAndUpdate({ exec });
    expect(res).toEqual({ status: 'skipped', reason: 'detached_head' });
  });
});
