import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { FileAssetStore } from './assetStore.ts';
import { FileEventLog } from './eventLog.ts';
import { FileWorkspacePersistence, resolveDataDir } from './persistence.ts';
import { createHerdrWatcher, listHerdrTargets } from './herdrAgents.ts';
import { createLeftoverWatcher, stopLeftoversIn } from './leftoverWatcher.ts';
import { errorMessage } from './errorMessage.ts';
import { findDesktopAgent } from './herdrDesktop.ts';
import { raiseHerdrApp } from './herdrRaise.ts';
import { createLaunchAgent } from './herdrLaunch.ts';
import { createRemoveHerdrWorkspace } from './herdrPoke.ts';
import { createJevSuggestModel, createSuggestModel } from './modelRouter.ts';
import { allowedHostNames, compress, httpTraffic, isAllowedHost, isLocalHostname, pickEncoding } from './http.ts';
import { createAnswerDrafter, fileDraftStore } from './answerDrafter.ts';
import { readDiskStatus } from './diskSpace.ts';
import { createPresetExtractor, createRunClaude } from './presetExtractor.ts';
import { INSPECT_SYSTEM_PROMPT } from './loopInspection.ts';
import { createLoopInspector } from './loopInspector.ts';
import { createKpiWatch } from './kpiWatch.ts';
import { parseEnforceCodes } from './graphInvariants.ts';
import { behaviorFromEnv } from './behaviorSettings.ts';
import { createScenarioServer } from './scenarioServer.ts';
import type { ServerUpdateResult } from '../src/sse/protocol.ts';
import { createTrustedNetworks } from './trustedNetworks.ts';

/**
 * The Verigraph server: the workspace runtime plus the built UI in `dist/`.
 *
 * Environment variables, read once at start:
 *   VERIGRAPH_DATA_DIR  where state.json, assets/ and server.json live (default ~/.verigraph)
 *   VERIGRAPH_HOST      address to listen on (default 127.0.0.1); on any other than loopback, other
 *                       machines may connect only on the networks trusted in the UI, which
 *                       trusted-networks.json in the data dir keeps
 *   VERIGRAPH_PORT      port to listen on (default: the previous run's port, else one the OS picks)
 *   VERIGRAPH_ALLOWED_HOSTS
 *                       comma-separated names the server answers to besides IP addresses, localhost,
 *                       *.localhost and this machine's mDNS name; `.example.test` also allows names under it
 *   VERIGRAPH_USAGE_DIR where Claude Code's status line writes usage limits while the display is on
 *   VERIGRAPH_CLAUDE_PROJECTS_DIR Claude Code's session records, for the tokens each agent used (default ~/.claude/projects)
 *                       (default ~/.claude/verigraph-usage)
 *   TYPESAFE_API_KEY    lets the settings choose TypeSafe's Jev instead of Haiku for the launch form's auto
 *                       model; Jev sends the investigation's objectives to TypeSafe (default: unset, Haiku only)
 *   VERIGRAPH_AGENT_VIEW_PASSWORD
 *                       password the UI asks for before it shows an agent's terminal (default: unset,
 *                       which turns the terminal view off)
 *   VERIGRAPH_INVARIANTS_ENFORCE_CODES
 *                       comma-separated error codes that block writes even in warn mode, so rules can be
 *                       raised one at a time; ignored in off and enforce. When set, even empty, it replaces
 *                       the codes of the "Graph invariants (Beta)" setting (default: unset). Suggested
 *                       order: (1) DANGLING_EDGE_ENDPOINT, DAG_CYCLE_DETECTED, EDGE_TYPE_MISMATCH,
 *                       CONCLUDED_FROM_INVALIDATED, BYPASSED_AWAITING_HUMAN; (2) add VALIDATED_WITHOUT_SUPPORT,
 *                       UNRESOLVED_REFUTATION; (3) add CONCLUDED_FROM_STALE_UPSTREAM or switch to enforce
 *
 * The four below are settings in the UI that apply without a restart, the defaults being the ones shown.
 * Setting the variable fixes the value there instead, for a machine that must not let agents loosen it.
 *   VERIGRAPH_PRESET_EXTRACT_HOURS  hours between `claude -p` runs that propose presets from what
 *                       the user wrote and audit the decisions agents made (default 24; 0 turns the
 *                       whole hourly schedule below off too, the UI buttons still work). Every hour, the same schedule also drafts
 *                       answers to the user's new questions into drafts.jsonl, hidden from the UI and agents;
 *                       `npm run drafts:stats` shows how often they matched
 *                       and counts, without claude, which features became due for an inspection; claude
 *                       then inspects only those, and may open an investigation asking what to do with one;
 *                       every 12 hours it also records which other KPIs moved, without claude
 *   VERIGRAPH_HERDR_AUTO_POKE_MINUTES
 *                       tell an idle herdr agent on its own once its turn has waited this many minutes,
 *                       on the herdr servers sending is turned on for in the settings
 *                       (default: off; the sidebar button still works)
 *   VERIGRAPH_HERDR_NEXT_STEP_ASK_MINUTES
 *                       once an investigation has needed a next step this many minutes, ask the idle agent
 *                       in charge, once, what the user must decide (default 15; 0 leaves it to the button)
 *   VERIGRAPH_INVARIANTS_MODE
 *                       deterministic graph invariant validation mode on writes: off, warn (default),
 *                       or enforce
 *   VERIGRAPH_RESOURCE_KPI_PROJECT
 *                       the project whose KPIs count the processes left running on this machine (default
 *                       none; the settings screen picks one)
 */

const log = (message: string) => process.stderr.write(`[verigraph] ${message}\n`);

const dataDir = resolveDataDir();
mkdirSync(dataDir, { recursive: true });
const serverFile = path.join(dataDir, 'server.json');
const readServerFile = (): { url?: string } => {
  try {
    return JSON.parse(readFileSync(serverFile, 'utf8')) as { url?: string };
  } catch {
    return {};
  }
};

// One server per data dir, or the two would overwrite each other's state.json.
// SQLite's exclusive lock is an OS file lock: the kernel releases it when this
// process dies, however it dies, so there is no stale lock to clean up.
const lock = new DatabaseSync(path.join(dataDir, 'server.lock'), { timeout: 0 });
try {
  lock.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;');
} catch {
  log(`another Verigraph server already uses ${dataDir}: ${readServerFile().url ?? 'URL unknown'}`);
  process.exit(1);
}
// A module-level binding alone does not keep the connection alive: once nothing reads it, the
// garbage collector closes it and releases the lock. This listener holds it until the process exits.
process.on('exit', () => lock.close());

const persistence = new FileWorkspacePersistence({ log });
const assets = new FileAssetStore({ dir: path.join(dataDir, 'assets') });
const eventLog = new FileEventLog({ dir: path.join(dataDir, 'events'), log });

const distDir = fileURLToPath(new URL('../dist/', import.meta.url));
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

const isFile = (file: string) => statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg', '.json']);
/** Compressed UI files by path and encoding, with the mtime they were made from, so a rebuild replaces them. */
const compressed = new Map<string, { mtimeMs: number; body: Buffer }>();

/**
 * Files from dist/; any other path gets index.html, so the app's own routes load. Hashed files under assets/ never
 * change, so browsers keep them; the rest is revalidated by ETag so a new build is picked up on the next load.
 */
function serveUi(req: http.IncomingMessage, res: http.ServerResponse): void {
  const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
  const candidate = path.join(distDir, pathname);
  const found = candidate.startsWith(distDir) && isFile(candidate);
  // A chunk of an older build is gone after a rebuild: index.html in its place would fail as a script.
  if (!found && pathname.startsWith('/assets/')) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found\n');
    return;
  }
  const file = found ? candidate : path.join(distDir, 'index.html');
  if (!isFile(file)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('The UI is not built yet: run `npm run build`.\n');
    return;
  }
  const { size, mtimeMs } = statSync(file);
  const etag = `W/"${size}-${Math.floor(mtimeMs)}"`;
  const headers: Record<string, string> = {
    'Content-Type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
    'Cache-Control': file === candidate && pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    ETag: etag,
    Vary: 'Accept-Encoding',
  };
  if (req.headers['if-none-match'] === etag) {
    httpTraffic.notModified += 1;
    res.writeHead(304, headers).end();
    return;
  }
  const encoding = COMPRESSIBLE.has(path.extname(file)) ? pickEncoding(res, size, true) : undefined;
  let body: Buffer;
  if (encoding) {
    const key = `${file}:${encoding}`;
    let cached = compressed.get(key);
    if (cached?.mtimeMs !== mtimeMs) compressed.set(key, (cached = { mtimeMs, body: compress(readFileSync(file), encoding) }));
    body = cached.body;
    headers['Content-Encoding'] = encoding;
  } else body = readFileSync(file);
  httpTraffic.raw += size;
  httpTraffic.sent += body.length;
  res.writeHead(200, headers);
  res.end(body);
}

const host = process.env.VERIGRAPH_HOST?.trim() || '127.0.0.1';
const loopbackOnly = isLocalHostname(host.includes(':') ? `[${host}]` : host);
// Any other Host is DNS rebinding.
const allowedHosts = allowedHostNames();

// Not trimmed: a password may end in a space.
const agentViewPassword = process.env.VERIGRAPH_AGENT_VIEW_PASSWORD || undefined;
const typesafeApiKey = process.env.TYPESAFE_API_KEY?.trim();
const invariantEnforceCodes =
  process.env.VERIGRAPH_INVARIANTS_ENFORCE_CODES === undefined
    ? undefined
    : parseEnforceCodes(process.env.VERIGRAPH_INVARIANTS_ENFORCE_CODES, log);
// Read once: the code never changes under a running server, and `npm start` restarts it after an update.
function gitVersion(): string | undefined {
  try {
    const cwd = fileURLToPath(new URL('..', import.meta.url));
    return execFileSync('git', ['describe', '--always', '--dirty'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

// One request at a time: the supervisor refuses a second check while one runs.
function askSupervisorToUpdate(): Promise<ServerUpdateResult> {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => done(() => reject(new Error('The update check timed out'))), 10 * 60_000);
    const onMessage = (msg: { type?: string; id?: string; result?: ServerUpdateResult }) => {
      if (msg?.type === 'update-result' && msg.id === id && msg.result) done(() => resolve(msg.result!));
    };
    const done = (finish: () => void) => {
      clearTimeout(timer);
      process.off('message', onMessage);
      finish();
    };
    process.on('message', onMessage);
    process.send!({ type: 'update', id });
  });
}

// Shared by the launch form and the KPI watch.
const launchAgent = createLaunchAgent();
const runtime = createScenarioServer({
  persistence,
  eventLog,
  assets,
  log,
  // Runs herdr only for the herdr servers the user turned on in the settings.
  watchHerdr: (onAgents, watched) => createHerdrWatcher({ onAgents, watched, log }),
  herdrTargets: () => listHerdrTargets(),
  watchLeftovers: (onTrees) => createLeftoverWatcher({ onTrees, log }),
  usageDir: process.env.VERIGRAPH_USAGE_DIR?.trim() || path.join(homedir(), '.claude', 'verigraph-usage'),
  draftsFile: path.join(dataDir, 'drafts.jsonl'),
  claudeProjectsDir: process.env.VERIGRAPH_CLAUDE_PROJECTS_DIR?.trim() || path.join(homedir(), '.claude', 'projects'),
  // Without claude installed extraction stops after its first try.
  // Drafts stay in their own file, out of state.json, so no agent or page ever reads them.
  extractPresets: (registry, behavior) => {
    const draftsStore = fileDraftStore(path.join(dataDir, 'drafts.jsonl'), log);
    return createPresetExtractor({
      registry,
      log,
      intervalHours: () => behavior().presetExtractHours,
      store: draftsStore,
      drafter: createAnswerDrafter({ registry, log, store: draftsStore }),
      kpiWatch: createKpiWatch({ registry, store: draftsStore, launchAgent }),
      inspector: createLoopInspector({ registry, log, store: draftsStore, run: createRunClaude(INSPECT_SYSTEM_PROMPT), invariantsMode: () => behavior().invariantsMode }),
    });
  },
  ...(loopbackOnly ? {} : { trustedNetworks: createTrustedNetworks({ file: path.join(dataDir, 'trusted-networks.json'), log }) }),
  allowedHosts,
  version: gitVersion(),
  ...(invariantEnforceCodes ? { invariantEnforceCodes } : {}),
  behaviorEnv: behaviorFromEnv(process.env),
  // Under `npm start` the supervisor does the update and restarts this server; elsewhere there is nobody to ask.
  ...(process.send ? { update: askSupervisorToUpdate } : {}),
  // The lookup runs with this machine's GitHub token, so only a server that only this machine can reach offers it. Without a token or gh, links simply show no state.
  ...(loopbackOnly ? { githubLinks: {} } : {}),
  ...(agentViewPassword ? { agentScreen: { password: agentViewPassword } } : {}),
  // Only a page on this machine may type into an agent's terminal, whatever address the server listens on.
  herdrPoke: {
    // Archiving says the work is over; a clean worktree loses nothing, as its branch stays.
    // Servers started in the worktree outlive it. herdr closes the panes that started them first, and a shell or agent may
    // take a while to exit, so this looks twice; anything still missed stays in the header's list to stop by hand.
    removeWorktree: createRemoveHerdrWorkspace({
      ownWorkspace: process.env.HERDR_WORKSPACE_ID,
      afterRemove: (dir) => {
        for (const ms of [3_000, 15_000]) {
          setTimeout(() => {
            stopLeftoversIn(dir, { log })
              .then((n) => n > 0 && log(`Stopped ${n} leftover process tree(s) in ${dir}`))
              .catch((error: unknown) => log(`Stopping leftovers in ${dir} failed: ${errorMessage(error)}`));
          }, ms).unref();
        }
      },
    }),
  },
  // Likewise only a page on this machine may start one.
  launchAgent,
  // Only macOS has a way here to bring the terminal showing herdr forward; elsewhere just the focus moves.
  herdrFocus: process.platform === 'darwin' ? { raise: raiseHerdrApp, desktop: findDesktopAgent } : {},
  // Never closes the herdr workspace this server runs in.
  herdrStop: process.env.HERDR_WORKSPACE_ID ? { ownWorkspace: process.env.HERDR_WORKSPACE_ID } : {},
  // Haiku through the claude CLI, like preset extraction; without claude the form falls back to Sonnet.
  suggestModel: createSuggestModel(),
  // The settings switch to Jev only while the server has the key.
  ...(typesafeApiKey ? { jevSuggestModel: createJevSuggestModel(typesafeApiKey) } : {}),
});

const server = http.createServer((req, res) => {
  if (!isAllowedHost(req, allowedHosts)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Forbidden host\n');
    return;
  }
  runtime.middleware(req, res, () => serveUi(req, res));
});

// Reusing the previous port keeps open browser tabs and pinned URLs working across restarts.
const previousPort = Number(URL.parse(readServerFile().url ?? '')?.port) || 0;
const requestedPort = Number(process.env.VERIGRAPH_PORT) || 0;

// The header warns before the disk fills, while writing still works.
const checkDisk = () => runtime.registry.setDisk(readDiskStatus(dataDir));
checkDisk();
setInterval(checkDisk, 60_000).unref();

function listen(port: number): void {
  server.once('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE' && !requestedPort && port !== 0) return listen(0);
    log(`could not listen on ${host}:${port}: ${error.message}`);
    process.exit(1);
  });
  server.listen(port, host, () => {
    const { port: actual } = server.address() as { port: number };
    // A wildcard address is not one a client can connect to.
    const reachable = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
    const url = `http://${reachable.includes(':') ? `[${reachable}]` : reachable}:${actual}`;
    // Written only while holding the lock, so it always names the live server, or a dead
    // one whose URL refuses connections. The next server overwrites it.
    writeFileSync(serverFile, `${JSON.stringify({ url, pid: process.pid })}\n`);
    log(`listening on ${url} (data: ${dataDir})`);
  });
}
listen(requestedPort || previousPort);

const draftsFile = path.join(dataDir, 'drafts.jsonl');
/** Writes what the HTTP responses sent since the last record, for the KPIs. */
function recordHttpTraffic(): void {
  const { raw, sent, notModified } = httpTraffic;
  if (raw > 0 || notModified > 0) fileDraftStore(draftsFile, log).append({ type: 'http', projectId: '', at: new Date().toISOString(), raw, sent, notModified });
  Object.assign(httpTraffic, { raw: 0, sent: 0, notModified: 0 });
}
setInterval(recordHttpTraffic, 3_600_000).unref();

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  server.close();
  server.closeAllConnections();
  recordHttpTraffic();
  // Flushes the debounced save of state.json.
  await runtime.dispose();
  process.exit(0);
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
