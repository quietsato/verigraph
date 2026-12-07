import { runCommand } from './runCommand.ts';

/**
 * The macOS app showing herdr: the `.app` bundle that a `herdr` process, or
 * one of its ancestors, runs from. herdr is a terminal program, so this is
 * whichever terminal the user attached it in. `ps` is the output of
 * `ps axo pid=,ppid=,uid=,comm=`. Undefined when no herdr client runs in an app.
 *
 * Both the herdr process and the app's own process must belong to `uid`. The
 * listing holds every user's processes, and the result is opened as this
 * user: without the check, another account could name a process `herdr`
 * inside a bundle of its own and have it launched here. An app this user
 * already runs is nothing new to open. The processes in between, such as
 * `login`, may be root's.
 */
export function herdrAppOf(ps: string, uid: number): string | undefined {
  const procs = new Map<number, { ppid: number; uid: number; comm: string }>();
  for (const line of ps.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (match) procs.set(Number(match[1]), { ppid: Number(match[2]), uid: Number(match[3]), comm: match[4]!.trim() });
  }
  for (const [pid, { comm, uid: owner }] of procs) {
    if (owner !== uid || !/(^|\/)herdr$/i.test(comm)) continue;
    // Bounded, so a ppid loop in a torn listing cannot spin.
    for (let at: number | undefined = pid, hops = 0; at !== undefined && hops < 32; hops++) {
      const proc = procs.get(at);
      if (!proc) break;
      const bundle = /^(.+?\.app)\/Contents\/MacOS\//.exec(proc.comm)?.[1];
      if (bundle && proc.uid === uid) return bundle;
      // Someone else's app up the chain is not ours to open; this herdr has no app.
      if (bundle) break;
      at = proc.ppid;
    }
  }
  return undefined;
}

/** Brings the app showing herdr to the front. Rejects when none is found, so the caller can say the focus moved unseen. */
// ponytail: raises the app, not the window; with several terminal windows the herdr one may stay behind. Script the window if that bites.
export async function raiseHerdrApp(): Promise<void> {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error('no user id on this platform');
  const app = herdrAppOf(await runCommand('ps', ['axo', 'pid=,ppid=,uid=,comm='], { timeoutMs: 5000 }), uid);
  if (!app) throw new Error('no app shows herdr on this machine');
  await runCommand('open', ['-a', app], { timeoutMs: 5000 });
}
