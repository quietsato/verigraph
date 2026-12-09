import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NETWORK_API_PATH } from '../../src/sse/protocol.ts';
import { createScenarioServer } from '../scenarioServer.ts';
import { createTrustedNetworks, linuxSignature } from '../trustedNetworks.ts';
import { listen } from './sseTestClient.ts';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

/** A server whose machine is on `network.id`, which the test changes like a move to another Wi-Fi. */
async function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'verigraph-networks-'));
  const file = path.join(dir, 'trusted-networks.json');
  const network: { id: string | undefined } = { id: 'home' };
  const networks = createTrustedNetworks({ file, readNetworkId: async () => network.id });
  await networks.refresh();
  const runtime = createScenarioServer({ trustedNetworks: networks });
  const http = await listen((req, res) => runtime.middleware(req, res, () => res.writeHead(200).end('ui')));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }), () => runtime.dispose(), http.close);
  const remote = { 'X-Forwarded-For': '192.0.2.10' };
  const url = `${http.baseUrl}${NETWORK_API_PATH}`;
  const trust = (name: string, headers: Record<string, string> = {}) =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ name }) });
  const archive = (id: string, archived: boolean, headers: Record<string, string> = {}) =>
    fetch(`${url}?id=${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ archived }) });
  return { ...http, file, network, networks, remote, url, trust, archive };
}

describe('trusted networks', () => {
  it('refuses other machines, UI included, until the user trusts the network on this machine', async () => {
    const { baseUrl, network, networks, remote, url, trust, archive } = await setup();
    const refused = await fetch(`${baseUrl}/`, { headers: remote });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: 'NETWORK_NOT_TRUSTED' } });
    expect((await fetch(`${baseUrl}/api/projects`, { headers: remote })).status).toBe(403);
    // This machine is never refused.
    expect((await fetch(`${baseUrl}/`)).status).toBe(200);
    expect(await (await fetch(url)).json()).toEqual({ trusted: false, identified: true, current: 'home', networks: [], canEdit: true });

    const trusted = await trust('Home');
    expect(trusted.status).toBe(200);
    expect(await trusted.json()).toMatchObject({ trusted: true, networks: [{ id: 'home', name: 'Home' }] });
    expect((await fetch(`${baseUrl}/`, { headers: remote })).status).toBe(200);
    expect(await (await fetch(url, { headers: remote })).json()).toMatchObject({ trusted: true, canEdit: false });
    // Only this machine may change the list.
    expect((await trust('Cafe', remote)).status).toBe(403);
    expect((await archive('home', true, remote)).status).toBe(403);
    expect((await fetch(`${url}?id=home`, { method: 'DELETE', headers: remote })).status).toBe(403);

    // Moving to another network refuses other machines at the next read, and coming back accepts them again.
    network.id = 'cafe';
    await networks.refresh();
    expect((await fetch(`${baseUrl}/`, { headers: remote })).status).toBe(403);
    network.id = 'home';
    await networks.refresh();
    expect((await fetch(`${baseUrl}/`, { headers: remote })).status).toBe(200);

    // Stopping trusting keeps the network, so it can be trusted again; only then can it be deleted.
    expect((await fetch(`${url}?id=home`, { method: 'DELETE' })).status).toBe(409);
    const archived = await archive('home', true);
    expect(await archived.json()).toMatchObject({ trusted: false, networks: [{ id: 'home', archivedAt: expect.any(String) }] });
    expect((await fetch(`${baseUrl}/`, { headers: remote })).status).toBe(403);
    expect(await (await archive('home', false)).json()).toMatchObject({ trusted: true, networks: [{ id: 'home', name: 'Home' }] });
    expect((await archive('cafe', true)).status).toBe(404);
    expect((await fetch(`${url}?id=cafe`, { method: 'DELETE' })).status).toBe(404);

    await archive('home', true);
    const removed = await fetch(`${url}?id=home`, { method: 'DELETE' });
    expect(await removed.json()).toMatchObject({ trusted: false, networks: [] });
    expect((await fetch(`${baseUrl}/`, { headers: remote })).status).toBe(403);
  });

  it('restores a network that is no longer trusted when this machine trusts it again', async () => {
    const { networks, trust } = await setup();
    const { addedAt } = (await (await trust('Home')).json()).networks[0];
    networks.setArchived('home', true);
    expect(networks.trusted()).toBe(false);
    const again = await (await trust('Home office')).json();
    expect(again).toMatchObject({ trusted: true, networks: [{ id: 'home', name: 'Home office', addedAt }] });
    expect(again.networks[0].archivedAt).toBeUndefined();
  });

  it('cannot trust a network it cannot tell apart', async () => {
    const { network, networks, url, trust } = await setup();
    network.id = undefined;
    await networks.refresh();
    expect(await (await fetch(url)).json()).toEqual({ trusted: false, identified: false, networks: [], canEdit: true });
    expect((await trust('Offline')).status).toBe(409);
    expect((await trust('')).status).toBe(400);
  });

  it('keeps the list across restarts', async () => {
    const { file, trust } = await setup();
    await trust('Home');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ networks: [{ id: 'home', name: 'Home' }] });
    const again = createTrustedNetworks({ file, readNetworkId: async () => 'home' });
    cleanups.push(() => again.stop());
    expect(again.trusted()).toBe(false);
    await again.refresh();
    expect(again.trusted()).toBe(true);
  });
});

describe('linuxSignature', () => {
  const route = [
    'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT',
    'eth0\t000200C0\t00000000\t0001\t0\t0\t100\t00FFFFFF\t0\t0\t0',
    'eth0\t00000000\t010200C0\t0003\t0\t0\t100\t00000000\t0\t0\t0',
  ].join('\n');
  const arp = (mac: string) =>
    ['IP address       HW type     Flags       HW address            Mask     Device', `192.0.2.1        0x1         0x2         ${mac}     *        eth0`].join('\n');

  it('pairs the default gateway with its MAC address', () => {
    expect(linuxSignature(route, arp('00:00:5e:00:53:01'))).toBe('IPv4.Router=192.0.2.1;IPv4.RouterHardwareAddress=00:00:5e:00:53:01');
  });

  it('cannot tell a network without a resolved gateway', () => {
    expect(linuxSignature(route, arp('00:00:00:00:00:00'))).toBeUndefined();
    expect(linuxSignature(route.split('\n').slice(0, 2).join('\n'), arp('00:00:5e:00:53:01'))).toBeUndefined();
  });
});
