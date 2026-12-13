// Run from the repository root with Node 24 and the pre-Decision commit available locally.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { API_VERSION } from '../src/sse/protocol.ts';

const baseline = '2f24611b0024c3943adc61f7966951881026f289';
const current = process.cwd();
const tmp = mkdtempSync(join(tmpdir(), 'verigraph-upgrade-'));
const old = join(tmp, 'old');
const data = join(tmp, 'data');
const env = { ...process.env, VERIGRAPH_HOST: '127.0.0.1', VERIGRAPH_PORT: '',
  VERIGRAPH_DATA_DIR: data, VERIGRAPH_PRESET_EXTRACT_HOURS: '0',
  VERIGRAPH_USAGE_DIR: join(tmp, 'usage'), VERIGRAPH_CLAUDE_PROJECTS_DIR: join(tmp, 'projects') };

async function withServer(cwd, check) {
  const file = join(data, 'server.json');
  rmSync(file, { force: true });
  const server = spawn(process.execPath, ['server/main.ts'], { cwd, env, stdio: 'inherit' });
  const closed = once(server, 'close');
  try {
    for (let i = 0; i < 100 && !existsSync(file) && server.exitCode === null; i++) await delay(100);
    const { url, pid } = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(pid, server.pid);
    const info = await fetch(url + '/api/server');
    assert.equal((await info.json()).apiVersion, cwd === old ? '0.3.0' : API_VERSION);
    const cli = (root, ...args) => execFileSync(process.execPath, ['scripts/verigraph-cli.mjs',
      '--url', url, '--actor', 'upgrade-test', '--project', 'demo', ...args], { cwd: root, env });
    const read = async (path) => {
      const res = await fetch(url + '/api/projects/demo/investigations/upgrade/' + path);
      assert.equal(res.status, 200);
      return res.json();
    };
    const snapshot = async () => ({
      graph: (await read('graph')).graph, events: (await read('history')).events,
    });
    return await check(cli, snapshot);
  } finally {
    server.kill('SIGTERM');
    await closed;
  }
}

try {
  mkdirSync(old);
  const archive = join(tmp, 'baseline.tar');
  execFileSync('git', ['archive', '--output', archive, baseline]);
  execFileSync('tar', ['-xf', archive, '-C', old]);
  // Both revisions use the same locked dependencies.
  assert.deepEqual(readFileSync(join(old, 'package-lock.json')), readFileSync('package-lock.json'));
  symlinkSync(join(current, 'node_modules'), join(old, 'node_modules'), 'dir');
  const before = await withServer(old, async (cli, snapshot) => {
    cli(old, 'create-investigation', '--id', 'upgrade', '--title', 'Upgrade test');
    const run = (...args) => cli(old, '--investigation', 'upgrade', ...args);
    run('add-hypothesis', '--title', 'Layout matters');
    run('add-evidence', '--title', 'One trial', '--source', 'Trial log', '--supports', 'H1');
    run('set-status', '--id', 'H1', '--status', 'inconclusive');
    run('add-conclusion', '--from', 'H1:Small sample', '--title', 'Limited evidence', '--summary', 'One trial');
    return snapshot();
  });
  assert.ok(before.events.length && before.graph.nodes.C1);
  const after = await withServer(current, async (cli, snapshot) => {
    assert.deepEqual(await snapshot(), before);
    cli(old, '--investigation', 'upgrade', 'add-evidence', '--title', 'Follow-up', '--supports', 'H1', '--source', 'Log');
    assert.equal((await snapshot()).graph.nodes.E2.title, 'Follow-up');
    cli(current, '--investigation', 'upgrade', 'add-decision', '--from', 'C1', '--title', 'Wait',
      '--summary', 'Gather evidence', '--priority', 'Accuracy', '--tradeoff', 'Delay', '--decider', 'human');
    const state = await snapshot();
    assert.equal(state.graph.nodes.D1.decider, 'human');
    assert.deepEqual(state.events.slice(0, before.events.length), before.events);
    return state;
  });
  await withServer(current, async (_, snapshot) => assert.deepEqual(await snapshot(), after));
  console.log('Upgrade passed: original graph and history, legacy CLI write, decision, restart.');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
