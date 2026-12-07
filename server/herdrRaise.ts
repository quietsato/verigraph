import { runCommand } from './runCommand.ts';

/**
 * The macOS app showing herdr: the `.app` bundle that a `herdr` process, or
 * one of its ancestors, runs from. herdr is a terminal program, so this is
 * whichever terminal the user attached it in. `ps` is the output of
 * `ps axo pid=,ppid=,comm=`. Undefined when no herdr client runs in an app.
 */
export function herdrAppOf(ps: string): string | undefined {
  const procs = new Map<number, { ppid: number; comm: string }>();
  for (const line of ps.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (match) procs.set(Number(match[1]), { ppid: Number(match[2]), comm: match[3]!.trim() });
  }
  for (const [pid, { comm }] of procs) {
    if (!/(^|\/)herdr$/i.test(comm)) continue;
    // Bounded, so a ppid loop in a torn listing cannot spin.
    for (let at: number | undefined = pid, hops = 0; at !== undefined && hops < 32; hops++) {
      const proc = procs.get(at);
      if (!proc) break;
      const bundle = /^(.+?\.app)\/Contents\/MacOS\//.exec(proc.comm)?.[1];
      if (bundle) return bundle;
      at = proc.ppid;
    }
  }
  return undefined;
}

/** Brings the app showing herdr to the front. Rejects when none is found, so the caller can say the focus moved unseen. */
// ponytail: raises the app, not the window; with several terminal windows the herdr one may stay behind. Script the window if that bites.
export async function raiseHerdrApp(): Promise<void> {
  const app = herdrAppOf(await runCommand('ps', ['axo', 'pid=,ppid=,comm='], { timeoutMs: 5000 }));
  if (!app) throw new Error('no app shows herdr on this machine');
  await runCommand('open', ['-a', app], { timeoutMs: 5000 });
}
