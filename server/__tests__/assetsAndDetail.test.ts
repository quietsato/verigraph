import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { InvestigationAgent } from '../../src/agent/investigationAgent';
import { GraphStore } from '../../src/domain/graphStore';
import { applyGraphEvents, createInitialStreamState } from '../../src/domain/graphReducer';
import { workspacePaths } from '../../src/sse/protocol';
import { AssetError, FileAssetStore, MAX_ASSET_BYTES, MemoryAssetStore, decodeBase64Image } from '../assetStore';
import { createScenarioServer } from '../scenarioServer';
import { connectSse, listen } from './sseTestClient';

const SCRIPTS = fileURLToPath(new URL('../../scripts/', import.meta.url));

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

type Json = Record<string, any>;

/** Smallest valid-looking files per format: the signature plus a little padding. */
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, 2)]);
const GIF = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(16, 3)]);
const WEBP = Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.from([0x10, 0, 0, 0]), Buffer.from('WEBPVP8 ', 'ascii'), Buffer.alloc(8, 4)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

async function setup(options: Parameters<typeof createScenarioServer>[0] = {}) {
  const server = createScenarioServer({ intervalMs: 100, ...options });
  const http = await listen((req, res) =>
    server.middleware(req, res, () => {
      res.writeHead(404).end();
    }),
  );
  cleanups.push(() => server.dispose(), http.close);

  const request = async <T = Json>(method: string, urlPath: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${http.baseUrl}${urlPath}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as T };
  };

  const upload = async (data: Buffer, contentType: string, query = '') => {
    const res = await fetch(`${http.baseUrl}/api/assets${query}`, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: new Uint8Array(data),
    });
    return { status: res.status, body: (await res.json()) as Json };
  };

  let rpcId = 0;
  const mcp = async (name: string, args: Json) => {
    const res = await fetch(`${http.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } }),
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { result: { isError?: boolean; structuredContent?: Json; content: [{ text: string }] } }).result;
  };

  return { server, baseUrl: http.baseUrl, request, upload, mcp };
}

function runScript(script: string, args: string[], env: Record<string, string>) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [`${SCRIPTS}${script}`, ...args], {
      env: { ...process.env, VERIGRAPH_PROJECT: '', VERIGRAPH_INVESTIGATION: '', VERIGRAPH_SESSION: '', VERIGRAPH_ACTOR: '', ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (c: string) => (stdout += c));
    child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr += c));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end('');
  });
}

const ASSET_URL = /^\/api\/assets\/[0-9a-f-]{36}\.(png|jpg|webp|gif)$/;

describe('POST /api/assets', () => {
  it('stores a raw binary image and serves it back with safe headers', async () => {
    const { baseUrl, upload } = await setup();
    const res = await upload(PNG, 'image/png', '?alt=p99%20latency');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ mimeType: 'image/png', bytes: PNG.length });
    expect(res.body.url).toMatch(ASSET_URL);
    expect(res.body.id).toBe(path.basename(res.body.url, '.png'));
    expect(res.body.markdown).toBe(`![p99 latency](${res.body.url})`);

    const got = await fetch(`${baseUrl}${res.body.url}`);
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('image/png');
    expect(got.headers.get('x-content-type-options')).toBe('nosniff');
    expect(got.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(Buffer.from(await got.arrayBuffer()).equals(PNG)).toBe(true);
  });

  it('accepts JSON { dataBase64, mimeType, alt } for every raster type', async () => {
    const { request } = await setup();
    for (const [data, mimeType, ext] of [
      [PNG, 'image/png', 'png'],
      [JPEG, 'image/jpeg', 'jpg'],
      [WEBP, 'image/webp', 'webp'],
      [GIF, 'image/gif', 'gif'],
    ] as const) {
      const res = await request('POST', '/api/assets', { dataBase64: data.toString('base64'), mimeType, alt: 'chart [x]' });
      expect(res.status).toBe(201);
      expect(res.body.url.endsWith(`.${ext}`)).toBe(true);
      expect(res.body.markdown).toBe(`![chart x](${res.body.url})`);
    }
    // A data URL prefix is accepted too.
    const prefixed = await request('POST', '/api/assets', { dataBase64: `data:image/png;base64,${PNG.toString('base64')}`, mimeType: 'image/png' });
    expect(prefixed.status).toBe(201);
    expect(prefixed.body.markdown).toBe(`![](${prefixed.body.url})`);
  });

  it('rejects SVG, non-images, mismatched data and oversize uploads', async () => {
    const { request, upload } = await setup();
    expect(await upload(SVG, 'image/svg+xml')).toMatchObject({ status: 400, body: { error: { code: 'INVALID_INPUT' } } });
    expect(
      await request('POST', '/api/assets', { dataBase64: SVG.toString('base64'), mimeType: 'image/svg+xml' }),
    ).toMatchObject({ status: 400, body: { error: { code: 'INVALID_INPUT' } } });
    expect(
      await request('POST', '/api/assets', { dataBase64: `data:image/svg+xml;base64,${SVG.toString('base64')}` }),
    ).toMatchObject({ status: 400, body: { error: { code: 'INVALID_INPUT' } } });
    expect(await upload(Buffer.from('hello'), 'text/plain')).toMatchObject({ status: 400, body: { error: { code: 'INVALID_INPUT' } } });
    // Declared PNG, actually SVG.
    expect(await upload(SVG, 'image/png')).toMatchObject({ status: 400, body: { error: { code: 'INVALID_INPUT' } } });
    expect(await request('POST', '/api/assets', { dataBase64: '###', mimeType: 'image/png' })).toMatchObject({ status: 400 });

    const big = Buffer.concat([PNG, Buffer.alloc(MAX_ASSET_BYTES)]);
    expect(await upload(big, 'image/png')).toMatchObject({ status: 413, body: { error: { code: 'PAYLOAD_TOO_LARGE' } } });
    expect(
      await request('POST', '/api/assets', { dataBase64: big.toString('base64'), mimeType: 'image/png' }),
    ).toMatchObject({ status: 413, body: { error: { code: 'PAYLOAD_TOO_LARGE' } } });
  });

  it('refuses cross-origin uploads', async () => {
    const { request } = await setup();
    const res = await request('POST', '/api/assets', { dataBase64: PNG.toString('base64'), mimeType: 'image/png' }, { Origin: 'https://evil.example' });
    expect(res).toMatchObject({ status: 403, body: { error: { code: 'FORBIDDEN_ORIGIN' } } });
  });
});

describe('GET /api/assets/:filename', () => {
  it('returns 404 for unknown files and rejects path traversal', async () => {
    const { baseUrl } = await setup();
    expect((await fetch(`${baseUrl}/api/assets/00000000-0000-0000-0000-000000000000.png`)).status).toBe(404);
    for (const name of ['..%2Fstate.json', '..%2F..%2Fetc%2Fpasswd', 'x.svg', 'a.png%00.txt', '.png', 'a%2Fb.png']) {
      const res = await fetch(`${baseUrl}/api/assets/${name}`);
      expect(res.status, name).toBe(400);
      expect(((await res.json()) as Json).error.code).toBe('INVALID_INPUT');
    }
    // `..` segments are normalised away before routing, so they never reach the asset handler.
    expect((await fetch(`${baseUrl}/api/assets/../state.json`)).status).toBe(404);
  });
});

describe('asset stores', () => {
  it('FileAssetStore round-trips files under its directory', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'verigraph-assets-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const store = new FileAssetStore({ dir: path.join(dir, 'assets') });
    const saved = store.save(PNG, 'image/png');
    expect(saved.filename).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(readdirSync(path.join(dir, 'assets'))).toEqual([saved.filename]);
    expect(store.get(saved.filename)).toEqual({ data: PNG, mimeType: 'image/png' });
    expect(store.get('missing.png')).toBeNull();
    writeFileSync(path.join(dir, 'secret.png'), PNG);
    expect(store.get('../secret.png')).toBeNull();
    expect(() => store.save(SVG, 'image/svg+xml')).toThrow(AssetError);
  });

  it('MemoryAssetStore never touches disk and validates like the file store', () => {
    const store = new MemoryAssetStore();
    const saved = store.save(GIF, 'image/gif; charset=binary');
    expect(saved).toMatchObject({ mimeType: 'image/gif', bytes: GIF.length });
    expect(store.get(saved.filename)?.data.equals(GIF)).toBe(true);
    expect(() => store.save(Buffer.alloc(0), 'image/png')).toThrow(/empty/);
    expect(() => decodeBase64Image(PNG.toString('base64'), 'image/jpeg').mimeType).not.toThrow();
    expect(() => decodeBase64Image(`data:image/png;base64,${PNG.toString('base64')}`, 'image/jpeg')).toThrow(AssetError);
  });
});

describe('verigraph_upload_image MCP tool', () => {
  it('stores the image and returns url and markdown', async () => {
    const { baseUrl, mcp } = await setup();
    const result = await mcp('verigraph_upload_image', { dataBase64: PNG.toString('base64'), mimeType: 'image/png', alt: 'Pool wait p99' });
    expect(result.isError).toBeUndefined();
    const { url, markdown } = result.structuredContent!;
    expect(url).toMatch(ASSET_URL);
    expect(markdown).toBe(`![Pool wait p99](${url})`);
    expect((await fetch(`${baseUrl}${url}`)).status).toBe(200);

    const svg = await mcp('verigraph_upload_image', { dataBase64: SVG.toString('base64'), mimeType: 'image/svg+xml' });
    expect(svg.isError).toBe(true);
    expect(svg.content[0].text).toMatch(/must be one of/);
    const fake = await mcp('verigraph_upload_image', { dataBase64: SVG.toString('base64'), mimeType: 'image/png' });
    expect(fake.isError).toBe(true);
    expect(JSON.parse(fake.content[0].text).error.code).toBe('INVALID_INPUT');
  });

  it('shares storage with the REST endpoint of the same server', async () => {
    const assets = new MemoryAssetStore();
    const { mcp, server } = await setup({ assets });
    expect(server.assets).toBe(assets);
    const { url } = (await mcp('verigraph_upload_image', { dataBase64: JPEG.toString('base64'), mimeType: 'image/jpeg' })).structuredContent!;
    expect(assets.get(path.basename(url))?.mimeType).toBe('image/jpeg');
  });
});

describe('detail field', () => {
  const DETAIL = '#### Query\n```promql\nrate(errors[5m])\n```\n![chart](/api/assets/abc.png)';

  it('is saved over REST and streamed over SSE', async () => {
    const { baseUrl, request } = await setup();
    await request('POST', '/api/projects', { name: 'Payments', id: 'payments' });
    await request('POST', workspacePaths.investigations('payments'), { title: 'Refunds', id: 'inc-1' });
    const graph = (sub = '') => workspacePaths.graph('payments', 'inc-1', sub);
    const conn = await connectSse(baseUrl, workspacePaths.events('payments', 'inc-1'));
    cleanups.push(() => conn.close());
    await conn.waitForEvents(1);

    const added = await request('POST', graph('/evidence'), { title: 'Error rate', detail: DETAIL });
    expect(added.status).toBe(201);
    expect(added.body.node.detail).toBe(DETAIL);

    const next = `${DETAIL}\n\n![second](/api/assets/def.png)`;
    const patched = await request('PATCH', graph(`/nodes/${added.body.node.id}`), { detail: next });
    expect(patched.status).toBe(200);
    expect(patched.body.node.detail).toBe(next);

    const events = await conn.waitForEvents(3);
    const state = applyGraphEvents(createInitialStreamState(), events);
    expect(state.graph.nodes[added.body.node.id]!.detail).toBe(next);
    expect(events.at(-1)).toMatchObject({ type: 'node_updated', payload: { patch: { detail: next } } });

    expect((await request('PATCH', graph(`/nodes/${added.body.node.id}`), { detail: 42 })).status).toBe(400);
  });

  it('is accepted by every MCP write tool, including the status change', async () => {
    const { mcp, server } = await setup();
    await mcp('verigraph_open_investigation', { projectId: 'ops', investigationId: 'inc-9', title: 'Disk' });
    const target = { projectId: 'ops', investigationId: 'inc-9' };
    const s = (await mcp('verigraph_add_symptom', { ...target, title: 'Disk full', detail: 'df -h' })).structuredContent!.node;
    const h = (
      await mcp('verigraph_add_hypothesis', { ...target, title: 'Logs', detail: 'h', links: [{ fromNodeId: s.id, relation: 'suggests' }] })
    ).structuredContent!.node;
    const e = (await mcp('verigraph_add_evidence', { ...target, title: 'du', detail: '```\n/var/log 90G\n```' })).structuredContent!.node;
    expect([s.detail, h.detail, e.detail]).toEqual(['df -h', 'h', '```\n/var/log 90G\n```']);

    const status = await mcp('verigraph_update_hypothesis_status', { ...target, id: h.id, status: 'validated', detail: 'verdict' });
    expect(status.structuredContent!.node).toMatchObject({ status: 'validated', detail: 'verdict' });
    const updated = await mcp('verigraph_update_node', { ...target, id: e.id, detail: 'replaced' });
    expect(updated.structuredContent!.node.detail).toBe('replaced');

    const runtime = server.registry.getInvestigation('ops', 'inc-9')!;
    expect(runtime.store.getNode(h.id)?.detail).toBe('verdict');
    expect(runtime.store.getNode(e.id)?.detail).toBe('replaced');
  });

  it('flows through the agent and reducer while legacy query/snippet keep working', () => {
    const store = new GraphStore();
    const events: Parameters<Parameters<GraphStore['subscribe']>[0]>[0][] = [];
    store.subscribe((event) => events.push(event));
    const agent = new InvestigationAgent(store);
    agent.addSymptom({ title: 'S', detail: 'sym', query: 'q', snippet: 'out' });
    const h = agent.addHypothesis({ title: 'H', detail: 'a' });
    agent.updateHypothesisAssessment(h.id, { detail: 'b' });
    agent.updateHypothesisStatus(h.id, 'invalidated', { detail: 'c' });
    expect(store.getNode('S1')).toMatchObject({ detail: 'sym', query: 'q', snippet: 'out' });
    expect(store.getNode(h.id)?.detail).toBe('c');
    expect(events.at(-1)).toMatchObject({ type: 'status_changed', payload: { detail: 'c' } });
    // A status change without detail keeps the current one.
    agent.updateHypothesisStatus(h.id, 'validated');
    expect(store.getNode(h.id)?.detail).toBe('c');
    const replayed = applyGraphEvents(createInitialStreamState(), events);
    expect(replayed.graph.nodes[h.id]!.detail).toBe('c');
  });
});

describe('CLI', () => {
  it('uploads images and sets --detail', async () => {
    const { baseUrl, request } = await setup();
    const dir = mkdtempSync(path.join(tmpdir(), 'verigraph-cli-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'p99.png');
    writeFileSync(file, PNG);

    const up = await runScript('verigraph-cli.mjs', ['upload-image', file, '--alt', 'p99 latency'], { VERIGRAPH_URL: baseUrl });
    expect(up.stderr).toBe('');
    expect(up.code).toBe(0);
    const uploaded = JSON.parse(up.stdout);
    expect(Object.keys(uploaded)).toEqual(['url', 'markdown']);
    expect(uploaded.markdown).toBe(`![p99 latency](${uploaded.url})`);

    const add = await runScript('verigraph-cli.mjs', ['add-symptom', '--title', 'p99', '--detail', uploaded.markdown], { VERIGRAPH_URL: baseUrl });
    expect(add.code).toBe(0);
    const id = JSON.parse(add.stdout).node.id;
    const upd = await runScript('verigraph-cli.mjs', ['update-node', '--id', id, '--detail', 'new'], { VERIGRAPH_URL: baseUrl });
    expect(upd.code).toBe(0);
    expect((await request('GET', '/api/graph')).body.graph.nodes[id].detail).toBe('new');

    const svg = path.join(dir, 'x.svg');
    writeFileSync(svg, SVG);
    const bad = await runScript('verigraph-cli.mjs', ['upload-image', svg], { VERIGRAPH_URL: baseUrl });
    expect(bad.code).toBe(64);
  });
});
