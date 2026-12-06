#!/usr/bin/env node
// Verigraph server supervisor (`npm start`): builds the UI, runs server/main.ts, and
// rebuilds and restarts it after an hourly `gh` auto-update or the `r` key on the startup screen.
//
// The server reads VERIGRAPH_DATA_DIR, VERIGRAPH_HOST and VERIGRAPH_PORT (see server/main.ts).
// Environment variables of the supervisor itself:
//   VERIGRAPH_AUTO_UPDATE=0             Disable scheduled hourly checks (r key still works)
//   VERIGRAPH_UPDATE_INTERVAL_MS=<ms>   Override check interval (default: 3600000 = 1h, min 10s)

import { spawn } from 'node:child_process';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkAndUpdate, resolveUpdateConfig, shortSha } from './autoUpdate.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VITE_BIN = path.join(REPO_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite');
const DIST = path.join(REPO_ROOT, 'dist');
const DIST_NEXT = path.join(REPO_ROOT, 'dist-next');
const DIST_OLD = path.join(REPO_ROOT, 'dist-old');

const log = (msg) => process.stdout.write(`[verigraph] ${msg}\n`);
const logErr = (msg) => process.stderr.write(`[verigraph] ${msg}\n`);

let child = null;
let shuttingDown = false;
let restarting = false;
let updating = false;
let timer = null;

/**
 * Builds the UI into dist/; resolves to whether the build succeeded.
 *
 * The running server reads dist/ on every request, and `vite build` empties its output
 * directory first. So the build goes to dist-next/ and replaces dist/ only once it succeeds;
 * a failed build leaves the served UI as it was.
 */
async function build() {
  log('building the UI...');
  const viteArgs = ['build', '--outDir', DIST_NEXT, '--emptyOutDir', '--logLevel', 'warn'];
  const cmd = existsSync(VITE_BIN) ? VITE_BIN : 'npx';
  const args = existsSync(VITE_BIN) ? viteArgs : ['vite', ...viteArgs];
  const ok = await new Promise((resolve) => {
    const proc = spawn(cmd, args, { cwd: REPO_ROOT, stdio: ['ignore', 'inherit', 'inherit'], env: process.env });
    proc.on('error', () => resolve(false));
    proc.on('exit', (code) => resolve(code === 0));
  });
  if (!ok) {
    rmSync(DIST_NEXT, { recursive: true, force: true });
    return false;
  }
  // Two renames, so dist/ is missing only between them, not for the length of a delete.
  rmSync(DIST_OLD, { recursive: true, force: true });
  if (existsSync(DIST)) renameSync(DIST, DIST_OLD);
  renameSync(DIST_NEXT, DIST);
  rmSync(DIST_OLD, { recursive: true, force: true });
  return true;
}

function spawnServer() {
  // Keep stdin ignored on the server so this supervisor exclusively owns the `r` / `q` keys.
  const proc = spawn(process.execPath, ['server/main.ts'], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    env: process.env,
  });
  child = proc;
  // The UI's update button asks over IPC; the answer goes back before a restart ends the channel.
  proc.on('message', (msg) => {
    if (msg?.type !== 'update') return;
    void runUpdateCheck('manual', (res) => {
      if (proc.connected) proc.send({ type: 'update-result', id: msg.id, result: { status: res.status, ...(res.reason ? { reason: res.reason } : {}), ...(res.message ? { message: res.message } : {}), ...(res.fromSha ? { fromSha: shortSha(res.fromSha), toSha: shortSha(res.toSha) } : {}) } });
    });
  });

  proc.on('exit', (code, signal) => {
    if (child === proc) child = null;
    if (restarting || shuttingDown) return;
    // Unexpected exit (e.g. another server already uses the data dir): exit with the same status.
    cleanupInput();
    if (timer) clearInterval(timer);
    if (signal) process.kill(process.pid, signal);
    else process.exit(code ?? 0);
  });
}

function stopServer() {
  return new Promise((resolve) => {
    const proc = child;
    if (!proc || proc.exitCode !== null || proc.killed) {
      resolve();
      return;
    }
    const forceTimer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, 4000);
    proc.once('exit', () => {
      clearTimeout(forceTimer);
      resolve();
    });
    try {
      proc.kill('SIGTERM');
    } catch {
      clearTimeout(forceTimer);
      resolve();
    }
  });
}

async function restartServer() {
  restarting = true;
  try {
    // Build before stopping, so a failed build leaves the running server untouched.
    if (!(await build())) {
      logErr('build failed; keeping the running server.');
      return;
    }
    await stopServer();
    if (!shuttingDown) spawnServer();
  } finally {
    restarting = false;
  }
}

async function runUpdateCheck(trigger, onResult) {
  if (updating || shuttingDown) {
    onResult?.({ status: 'skipped', reason: 'busy' });
    return;
  }
  updating = true;
  if (trigger === 'manual') log('checking GitHub for updates via gh...');
  try {
    const res = await checkAndUpdate({ cwd: REPO_ROOT });
    onResult?.(res);
    switch (res.status) {
      case 'up_to_date':
        if (trigger === 'manual') {
          log(`already up to date (${res.branch} @ ${shortSha(res.localSha)})`);
        }
        break;
      case 'updated':
        log(
          `updated ${res.repo} (${res.branch}): ${shortSha(res.fromSha)} -> ${shortSha(res.toSha)}` +
            (res.installedDeps ? ' (+ npm install)' : '') +
            '; restarting server...',
        );
        await restartServer();
        break;
      case 'dirty':
        log(
          `new commit ${shortSha(res.remoteSha)} available on ${res.branch} (local ${shortSha(res.localSha)}), ` +
            'skipped auto-update because working tree has uncommitted changes.',
        );
        break;
      case 'skipped':
        if (trigger === 'manual') log(`update check skipped (${res.reason}).`);
        break;
      case 'error':
        logErr(`update check failed (${res.reason}): ${res.message}`);
        break;
    }
  } finally {
    updating = false;
  }
}

function cleanupInput() {
  try {
    if (process.stdin.isTTY && typeof process.stdin.setRawMode === 'function') {
      process.stdin.setRawMode(false);
    }
    process.stdin.pause();
  } catch {
    // ignore
  }
}

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (timer) clearInterval(timer);
  cleanupInput();
  await stopServer();
  process.exit(code);
}

function setupKeyboard() {
  const stdin = process.stdin;
  if (!stdin || stdin.destroyed) return;
  stdin.setEncoding('utf8');
  if (stdin.isTTY && typeof stdin.setRawMode === 'function') {
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', (chunk) => {
      const key = String(chunk);
      if (key === '\u0003' || key === 'q' || key === 'Q') {
        void shutdown(0);
      } else if (key === 'r' || key === 'R') {
        void runUpdateCheck('manual');
      }
    });
  } else if (stdin.readable) {
    // Non-TTY fallback: accept `r\n` if piped, without exiting on immediate EOF.
    let buf = '';
    stdin.on('data', (chunk) => {
      buf += String(chunk);
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim().toLowerCase();
        if (trimmed === 'r') void runUpdateCheck('manual');
        else if (trimmed === 'q') void shutdown(0);
      }
    });
  }
}

const config = resolveUpdateConfig(process.env);
const minutes = Math.round(config.intervalMs / 60_000);
if (config.enabled) {
  log(`auto-update enabled (every ${minutes}m via gh) · press r to check & update now, q to quit`);
  timer = setInterval(() => {
    void runUpdateCheck('scheduled');
  }, config.intervalMs);
} else {
  log('auto-update disabled (VERIGRAPH_AUTO_UPDATE=0) · press r to check & update now, q to quit');
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

setupKeyboard();
if (!(await build())) {
  logErr('build failed.');
  await shutdown(1);
}
spawnServer();
