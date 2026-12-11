// Sums CPU and memory of the processes that herdr, Verigraph and the agents
// they run use, so a user running many agents at once can see what is heavy.
// Reads only `ps` and `herdr pane list`; never stops a process.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

const exe = (args) => /^\S*?([^/\s]+)(\s|$)/.exec(args)?.[1] ?? '';
const SHELLS = new Set(['sh', 'zsh', 'bash', 'fish', 'dash']);

/** Kinds in display order. Shell wrappers (`zsh -c ... vitest`) are not counted as what they launch. */
const KINDS = [
  ['claude', (a) => exe(a) === 'claude' || /\/claude\/versions\//.test(a.split(' ')[0])],
  ['antigravity', (a) => exe(a) === 'antigravity'],
  ['verigraph-mcp', (a) => a.includes('verigraph-mcp.mjs')],
  ['verigraph-server', (a) => a.includes('server/main.ts') || a.includes('verigraph-start.mjs')],
  ['herdr', (a) => exe(a) === 'herdr'],
  ['vitest', (a) => a.includes('vitest')],
  ['vite', (a) => /\/vite(\.js)?(\s|$)|exec vite/.test(a)],
];
const AGENTS = new Set(['claude', 'antigravity']);
const LEFTOVER = new Set(['verigraph-server', 'verigraph-mcp', 'vite', 'vitest']);

export function kindOf(args) {
  if (SHELLS.has(exe(args))) return 'other';
  return KINDS.find(([, match]) => match(args))?.[0] ?? 'other';
}

/** Rows of `ps -axo pid=,ppid=,rss=,%cpu=,args=`; rss is in KiB. */
export function parsePs(stdout) {
  return stdout.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/.exec(line);
    return m ? [{ pid: +m[1], ppid: +m[2], rssKb: +m[3], cpu: +m[4], args: m[5] }] : [];
  });
}

/** Pane titles from `herdr pane list`, keyed by the agent's session id. */
export function paneTitles(stdout) {
  const panes = JSON.parse(stdout)?.result?.panes ?? [];
  return new Map(panes.flatMap((p) => (p.agent_session?.value ? [[p.agent_session.value, p.terminal_title_stripped ?? p.pane_id]] : [])));
}

const investigationOf = (args) => /Verigraph investigation (\S+?)\.?\s/.exec(args)?.[1];
const sessionOf = (args) => /--(?:session-id|resume)[ =](\S+)/.exec(args)?.[1];

function agentLabel(args, titles) {
  const inv = investigationOf(args);
  if (inv) return inv;
  const session = sessionOf(args);
  return (session && titles.get(session)) ?? session ?? args.slice(0, 60);
}

const add = (map, key, init, r) => {
  const t = map.get(key) ?? { ...init, count: 0, rssKb: 0, cpu: 0 };
  t.count += 1;
  t.rssKb += r.rssKb;
  t.cpu += r.cpu;
  map.set(key, t);
};

/**
 * Totals per kind; per agent (an agent process with all its descendants, so
 * tests and MCP servers it started count toward it); and trees left behind:
 * a tree whose root lost its parent (ppid 1) and holds Verigraph, vite or
 * vitest processes but no agent or herdr. `other` is split into processes
 * under an agent and the rest of the machine.
 */
export function summarize(rows, titles = new Map(), sortBy = 'rss') {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const kind = new Map(rows.map((r) => [r.pid, kindOf(r.args)]));
  const ancestors = (r) => {
    const chain = [];
    for (let p = r; p && p.pid !== 1 && chain.length < 64; p = byPid.get(p.ppid)) chain.push(p);
    return chain;
  };
  const kinds = new Map();
  const agents = new Map();
  const left = new Map();
  for (const r of rows) {
    const chain = ancestors(r);
    const agent = chain.find((p) => AGENTS.has(kind.get(p.pid)));
    const k = kind.get(r.pid);
    const shown = k !== 'other' ? k : agent ? 'other, under an agent' : 'rest of system';
    add(kinds, shown, { kind: shown }, r);
    if (agent) {
      // An agent started by another, such as `claude -p` from a Bash call, has neither; it takes the nearest one above.
      const above = chain.filter((p) => AGENTS.has(kind.get(p.pid))).map((p) => p.args);
      const nearest = (of) => above.map(of).find(Boolean);
      add(agents, agent.pid, { pid: agent.pid, label: agentLabel(agent.args, titles), session: nearest(sessionOf), investigation: nearest(investigationOf) }, r);
    }
    const root = chain.at(-1);
    if (root?.ppid === 1 && !chain.some((p) => AGENTS.has(kind.get(p.pid)) || kind.get(p.pid) === 'herdr')) {
      add(left, root.pid, { pid: root.pid, args: root.args, leftover: false }, r);
      if (LEFTOVER.has(k)) left.get(root.pid).leftover = true;
    }
  }
  const order = [...KINDS.map(([k]) => k), 'other, under an agent', 'rest of system'];
  return {
    kinds: [...kinds.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)),
    agents: [...agents.values()].sort((a, b) => (sortBy === 'cpu' ? b.cpu - a.cpu : b.rssKb - a.rssKb)),
    leftBehind: [...left.values()].filter((t) => t.leftover).map(({ leftover, ...t }) => t).sort((a, b) => b.rssKb - a.rssKb),
  };
}

const mb = (kb) => `${(kb / 1024).toFixed(0)} MB`;
const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);

export function formatSummary({ kinds, agents, leftBehind }, top = 15, sortBy = 'rss') {
  const lines = ['Kind                      Count       RSS     CPU'];
  for (const k of kinds) lines.push(`${pad(k.kind, 23)} ${lpad(k.count, 7)} ${lpad(mb(k.rssKb), 9)} ${lpad(k.cpu.toFixed(1), 6)}%`);
  lines.push(
    '',
    `Agents with all their descendants, top ${Math.min(top, agents.length)} of ${agents.length} by ${sortBy === 'cpu' ? 'CPU' : 'RSS'}`,
    '(overlaps the kinds above: an agent row includes its MCP servers and tests)',
  );
  for (const a of agents.slice(0, top)) lines.push(`${lpad(mb(a.rssKb), 9)} ${lpad(a.cpu.toFixed(1), 6)}%  ${lpad(a.count, 3)} procs  pid ${lpad(a.pid, 6)}  ${a.label}`);
  lines.push('', `Left behind (parent exited): ${leftBehind.length} trees`);
  for (const t of leftBehind) lines.push(`${lpad(mb(t.rssKb), 9)}  ${lpad(t.count, 3)} procs  pid ${lpad(t.pid, 6)}  ${t.args.slice(0, 80)}`);
  return `${lines.join('\n')}\n`;
}

export async function collect(sortBy = 'rss') {
  const { stdout } = await run('ps', ['-axo', 'pid=,ppid=,rss=,%cpu=,args='], { maxBuffer: 16 * 1024 * 1024 });
  let titles = new Map();
  try {
    titles = paneTitles((await run('herdr', ['pane', 'list'], { timeout: 5000, maxBuffer: 16 * 1024 * 1024 })).stdout);
  } catch {
    // herdr is optional: agents are then labeled by session id.
  }
  return summarize(parsePs(stdout), titles, sortBy);
}
