#!/usr/bin/env node
// Verigraph dev & MCP server supervisor with hourly `gh` auto-update and
// interactive `r` key check-and-update on the startup screen.
//
// Forwards all CLI arguments straight to Vite (e.g. `--port 5173 --strictPort`).
// Environment variables:
//   VERIGRAPH_AUTO_UPDATE=0             Disable scheduled hourly checks (r key still works)
//   VERIGRAPH_UPDATE_INTERVAL_MS=<ms>   Override check interval (default: 3600000 = 1h, min 10s)

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkAndUpdate, resolveUpdateConfig, shortSha } from './autoUpdate.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VITE_BIN = path.join(REPO_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite');
const VITE_ARGS = process.argv.slice(2);

const log = (msg) => process.stdout.write(`[verigraph] ${msg}\n`);
const logErr = (msg) => process.stderr.write(`[verigraph] ${msg}\n`);

let child = null;
let shuttingDown = false;
let restarting = false;
let updating = false;
let timer = null;

function spawnVite() {
  const cmd = existsSync(VITE_BIN) ? VITE_BIN : 'npx';
  const args = existsSync(VITE_BIN) ? VITE_ARGS : ['vite', ...VITE_ARGS];
  // Keep stdin ignored on Vite so this supervisor exclusively owns the `r` / `q` keys.
  const proc = spawn(cmd, args, {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: process.env,
  });
  child = proc;

  proc.on('exit', (code, signal) => {
    if (child === proc) child = null;
    if (restarting || shuttingDown) return;
    // Unexpected exit (e.g. port already in use under --strictPort): exit with the same status.
    cleanupInput();
    if (timer) clearInterval(timer);
    if (signal) process.kill(process.pid, signal);
    else process.exit(code ?? 0);
  });
}

function stopVite() {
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

async function restartVite() {
  restarting = true;
  try {
    await stopVite();
    if (!shuttingDown) spawnVite();
  } finally {
    restarting = false;
  }
}

async function runUpdateCheck(trigger) {
  if (updating || shuttingDown) return;
  updating = true;
  if (trigger === 'manual') log('checking GitHub for updates via gh...');
  try {
    const res = await checkAndUpdate({ cwd: REPO_ROOT });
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
        await restartVite();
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
  await stopVite();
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
spawnVite();
