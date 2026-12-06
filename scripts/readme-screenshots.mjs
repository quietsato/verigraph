#!/usr/bin/env node
// Retakes the README screenshots in docs/images/ (`npm run screenshots`).
//
// Builds the UI, starts a server on an empty temporary data dir so only the demo project
// exists, plays demo/inc-4127 to the end, adds a made-up investigation waiting on a human,
// and captures each shot with Playwright in the installed Google Chrome at 1440x900 @2x.
// Nothing from ~/.verigraph or ~/.claude is read, so real investigations never appear in the images.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'images');
const DEMO = { project: 'demo', investigation: 'inc-4127' };
const WAIT = { project: 'demo', investigation: 'readme-awaiting-human' };

const shots = [
  // The DAG needs the width, so only the shot about the sidebar's waiting list opens it.
  { file: '01-overview.png', theme: 'light', target: DEMO, node: 'H1', sidebar: false },
  { file: '02-dark.png', theme: 'dark', target: DEMO, node: 'H1', sidebar: false },
  { file: '03-awaiting-human.png', theme: 'light', target: WAIT, node: 'A1', sidebar: true },
];

execFileSync(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'warn'], { cwd: ROOT, stdio: 'inherit' });

const dataDir = mkdtempSync(path.join(tmpdir(), 'verigraph-screenshots-'));
const server = spawn(process.execPath, ['server/main.ts'], {
  cwd: ROOT,
  stdio: ['ignore', 'ignore', 'inherit'],
  // The usage limits stay off: their directory under the temporary data dir does not exist.
  env: { ...process.env, VERIGRAPH_DATA_DIR: dataDir, VERIGRAPH_PORT: '', VERIGRAPH_USAGE_DIR: path.join(dataDir, 'usage') },
});

try {
  const url = await waitForServer(path.join(dataDir, 'server.json'));
  const cli = (args) => execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'verigraph-cli.mjs'), '--url', url, '--actor', 'claude-code', ...args], { cwd: ROOT, encoding: 'utf8' });

  const res = await fetch(`${url}/api/projects/${DEMO.project}/investigations/${DEMO.investigation}/scenario/run-all`, { method: 'POST', headers: { Origin: url } });
  if (!res.ok) throw new Error(`run-all failed: ${res.status} ${await res.text()}`);
  seedAwaitingHuman(cli);

  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const shot of shots) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: shot.theme });
      await context.addInitScript(({ theme, sidebar }) => {
        localStorage.setItem('verigraph.theme', theme);
        localStorage.setItem('verigraph.locale', 'ja');
        localStorage.setItem('verigraph.leftSidebarPinned', String(sidebar));
        localStorage.setItem('verigraph.leftSidebarOpen', String(sidebar));
      }, shot);
      const page = await context.newPage();
      const query = new URLSearchParams({ project: shot.target.project, investigation: shot.target.investigation, node: shot.node });
      await page.goto(`${url}/?${query}`);
      await page.waitForLoadState('networkidle');
      // Let the ELK layout, fit-view and panel transitions settle.
      await page.waitForTimeout(2000);
      await page.screenshot({ path: path.join(OUT, shot.file) });
      await context.close();
      console.log(`wrote docs/images/${shot.file}`);
    }
  } finally {
    await browser.close();
  }
} finally {
  server.kill();
  rmSync(dataDir, { recursive: true, force: true });
}

async function waitForServer(file) {
  for (let i = 0; i < 100; i++) {
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')).url;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start within 10s');
}

/** A small made-up investigation whose next action waits on a human decision. */
function seedAwaitingHuman(cli) {
  cli(['create-investigation', '--project', WAIT.project, '--id', WAIT.investigation, '--title', '夜間バッチの遅延']);
  const t = ['--project', WAIT.project, '--investigation', WAIT.investigation];
  cli([...t, 'add-symptom', '--id', 'S1', '--title', '夜間の集計バッチが 2 時間遅れて終わる', '--severity', 'high', '--source', 'Cron ログ']);
  cli([...t, 'add-hypothesis', '--id', 'H1', '--title', '集計テーブルのインデックスが効いていない', '--from', 'S1']);
  cli([...t, 'add-hypothesis', '--id', 'H2', '--title', 'バックアップと実行時間が重なっている', '--from', 'S1']);
  cli([...t, 'add-evidence', '--id', 'E1', '--title', 'EXPLAIN でフルスキャンを確認', '--source', 'PostgreSQL', '--supports', 'H1']);
  cli([...t, 'add-evidence', '--id', 'E2', '--title', 'バックアップは 1 時に終わっている', '--source', 'バックアップのログ', '--refutes', 'H2']);
  // Settle the hypotheses after their evidence, or the evidence marks them stale.
  cli([...t, 'set-status', '--id', 'H1', '--status', 'validated']);
  cli([...t, 'set-status', '--id', 'H2', '--status', 'invalidated']);
  cli([...t, 'add-conclusion', '--id', 'C1', '--title', '複合インデックスを足して集計を速くする', '--from', 'H1']);
  cli([...t, 'add-next-action', '--id', 'A1', '--title', '本番にインデックスを作る', '--from', 'C1']);
  cli([...t, 'request-human', '--id', 'A1', '--ask', 'インデックスの作成中は書き込みが遅くなります。今夜のメンテナンス時間に作ってよいですか。', '--option', '今夜作る', '--option', '週末まで待つ']);
}
