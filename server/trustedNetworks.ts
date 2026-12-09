import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { NetworkInfo, TrustedNetwork } from '../src/sse/protocol.ts';

/**
 * Networks the user trusts a server listening beyond loopback on. A network is told apart by its
 * router: the router's IP and MAC address. Only their SHA-256 is kept, so neither address reaches
 * the file or the UI. Without a router to read (offline, or a VPN as the primary route) the
 * network counts as not trusted.
 */

/** `NetworkSignature` of the primary IPv4 service in macOS's dynamic store, e.g. `IPv4.Router=…;IPv4.RouterHardwareAddress=…`. */
async function readMacSignature(): Promise<string | undefined> {
  const global = await scutil('show State:/Network/Global/IPv4');
  const service = /PrimaryService : (\S+)/.exec(global)?.[1];
  if (!service) return undefined;
  const signature = /NetworkSignature : (\S+)/.exec(await scutil(`show State:/Network/Service/${service}/IPv4`))?.[1];
  return signature?.includes('RouterHardwareAddress=') ? signature : undefined;
}

function scutil(command: string): Promise<string> {
  return new Promise((resolve) => {
    const child = execFile('scutil', { timeout: 5000 }, (error, stdout) => resolve(error ? '' : stdout));
    child.stdin?.end(`${command}\n`);
  });
}

/** The default gateway in `/proc/net/route` and its MAC in `/proc/net/arp`, in the same form as macOS's signature. */
export function linuxSignature(route: string, arp: string): string | undefined {
  const fields = route
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .find((f) => f[1] === '00000000' && f[2] && f[2] !== '00000000');
  if (!fields) return undefined;
  // Little-endian hex: 0102000A is 10.0.2.1.
  const gateway = fields[2]!.match(/../g)!.reverse().map((byte) => parseInt(byte, 16)).join('.');
  const mac = arp
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .find((f) => f[0] === gateway && f[3] && f[3] !== '00:00:00:00:00:00')?.[3];
  return mac ? `IPv4.Router=${gateway};IPv4.RouterHardwareAddress=${mac}` : undefined;
}

async function readLinuxSignature(): Promise<string | undefined> {
  try {
    return linuxSignature(await readFile('/proc/net/route', 'utf8'), await readFile('/proc/net/arp', 'utf8'));
  } catch {
    return undefined;
  }
}

/** The current network's signature, hashed; undefined when it cannot be told. */
export async function readNetworkId(): Promise<string | undefined> {
  const signature = process.platform === 'darwin' ? await readMacSignature() : process.platform === 'linux' ? await readLinuxSignature() : undefined;
  return signature ? createHash('sha256').update(signature).digest('hex') : undefined;
}

export interface TrustedNetworks {
  /** Whether the network the machine is on now is one the user trusts. */
  trusted(): boolean;
  info(canEdit: boolean): NetworkInfo;
  /** Trusts the current network under `name`, restoring it if it was trusted before; throws when it cannot be told. */
  add(name: string): TrustedNetwork;
  /** Stops or resumes trusting one; false when there is no such network. */
  setArchived(id: string, archived: boolean): boolean;
  /** Forgets one that is no longer trusted; false when there is none such. */
  remove(id: string): boolean;
  /** Reads the current network again. */
  refresh(): Promise<void>;
  stop(): void;
}

export interface TrustedNetworksOptions {
  /** `trusted-networks.json` in the data dir. */
  file: string;
  readNetworkId?: () => Promise<string | undefined>;
  /** How often the current network is read again. */
  intervalMs?: number;
  log?: (message: string) => void;
}

export function createTrustedNetworks({ file, readNetworkId: read = readNetworkId, intervalMs = 30_000, log = () => {} }: TrustedNetworksOptions): TrustedNetworks {
  let networks: TrustedNetwork[] = [];
  try {
    networks = (JSON.parse(readFileSync(file, 'utf8')) as { networks: TrustedNetwork[] }).networks;
  } catch {
    // No file yet: nothing trusted.
  }
  // Undefined until the first read, so the server refuses other machines until it knows.
  let current: string | undefined;
  let wasTrusted: boolean | undefined;
  const save = () => writeFileSync(file, `${JSON.stringify({ networks }, null, 2)}\n`);
  const trusted = () => current !== undefined && networks.some((n) => n.id === current && !n.archivedAt);
  const report = () => {
    const now = trusted();
    if (now !== wasTrusted) log(now ? 'on a trusted network: other machines may connect' : 'not on a trusted network: refusing other machines');
    wasTrusted = now;
  };

  const refresh = async () => {
    current = await read();
    report();
  };
  void refresh();
  const timer = setInterval(() => void refresh(), intervalMs);
  timer.unref();

  return {
    trusted,
    info: (canEdit) => ({ trusted: trusted(), identified: current !== undefined, ...(current ? { current } : {}), networks, canEdit }),
    add(name) {
      if (!current) throw new Error('The current network cannot be told apart');
      const before = networks.find((n) => n.id === current);
      const network: TrustedNetwork = { id: current, name, addedAt: before?.addedAt ?? new Date().toISOString() };
      networks = [...networks.filter((n) => n.id !== current), network];
      save();
      report();
      return network;
    },
    setArchived(id, archived) {
      if (!networks.some((n) => n.id === id)) return false;
      networks = networks.map((n) => {
        if (n.id !== id) return n;
        const { archivedAt, ...rest } = n;
        return archived ? { ...rest, archivedAt: archivedAt ?? new Date().toISOString() } : rest;
      });
      save();
      report();
      return true;
    },
    remove(id) {
      if (!networks.some((n) => n.id === id && n.archivedAt)) return false;
      networks = networks.filter((n) => n.id !== id);
      save();
      return true;
    },
    refresh,
    stop: () => clearInterval(timer),
  };
}
